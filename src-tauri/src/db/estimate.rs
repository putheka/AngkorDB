//! About how many rows an `UPDATE` or `DELETE` would touch, without running it (ANG-189).
//!
//! The number is the planner's: `EXPLAIN` without `ANALYZE` never runs the statement, so no row
//! changes and no trigger fires. Planning can still call a function the statement mentions (one
//! marked `IMMUTABLE` or `STABLE`), and nothing stops such a function from calling another that
//! writes. So it all happens in a **read-only** transaction that is rolled back: the server
//! refuses the write, and the answer is "can't tell".
//!
//! It runs on the tab's own connection, because that is where the statement will run: the
//! tab's `search_path`, temporary tables and open transaction decide which table it means. If the
//! tab is in a transaction, a savepoint keeps that transaction as it was.

use std::error::Error;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::Mutex;
use tokio_postgres::error::SqlState;
use tokio_postgres::types::{FromSql, Type};
use tokio_postgres::{Client, Row};

use crate::db::classify::{self, Kind};
use crate::db::fields::{self, Filled};
use crate::db::script;
use crate::db::session::Session;
use crate::error::AppError;
use crate::models::estimate::{CascadeTable, EstimateOutcome, WriteEstimate, WriteTarget};
use crate::models::fields::FieldValue;

/// After this the question is asked without the numbers.
const BUDGET: Duration = Duration::from_secs(1);
/// Too little time left to start another statement.
const TOO_LATE: Duration = Duration::from_millis(20);
const SAVEPOINT: &str = "angkordb_estimate";

const SLOW: &str = "The server took too long to say.";
const BUSY: &str = "This tab is still busy with something else.";
const FAILED_TRANSACTION: &str = "The open transaction has failed. Roll it back first.";
const AFTER_CHANGE: &str = "An earlier statement here can change what this one works on.";
const NO_VALUE: &str = "It has a field without a value.";
const RUNS_IN_EXPLAIN: &str = "EXPLAIN ANALYZE runs the statement, so it isn't planned first.";

/// Commands that leave alone what a table name means to the statements after them.
const HARMLESS: &[&str] = &[
    "",
    "SELECT",
    "WITH",
    "VALUES",
    "TABLE",
    "SHOW",
    "EXPLAIN",
    "INSERT",
    "UPDATE",
    "DELETE",
    "MERGE",
    "BEGIN",
    "START",
    "COPY TO",
    "COPY FROM",
];

/// One `UPDATE` or `DELETE` to look at.
struct Question {
    script: u32,
    start: u32,
    text: String,
    /// With the values of its fields, when it has any.
    filled: Option<Filled>,
    /// Why there is no point in asking the server.
    known_reason: Option<&'static str>,
}

/// The statements of `scripts` that update or delete, in the order they would run.
fn questions(scripts: &[String], values: &[FieldValue]) -> Vec<Question> {
    let mut out = Vec::new();
    let mut settled = true;
    for (index, sql) in scripts.iter().enumerate() {
        for statement in script::split(sql) {
            let text = &sql[statement.start..statement.end];
            let class = classify::classify(text);
            if class.kind == Kind::Write && matches!(class.command.as_str(), "UPDATE" | "DELETE") {
                let analyzed = crate::db::query::command_word(text) == "EXPLAIN";
                let filled = if values.is_empty() {
                    Ok(None)
                } else {
                    fields::fill(text, values)
                };
                out.push(Question {
                    script: u32::try_from(index).unwrap_or(u32::MAX),
                    start: statement.utf16_start,
                    text: text.to_owned(),
                    known_reason: if !settled {
                        Some(AFTER_CHANGE)
                    } else if analyzed {
                        Some(RUNS_IN_EXPLAIN)
                    } else if filled.is_err() {
                        Some(NO_VALUE)
                    } else {
                        None
                    },
                    filled: filled.unwrap_or_default(),
                });
            }
            if !HARMLESS.contains(&class.command.as_str()) || class.unlocks_writes {
                settled = false;
            }
        }
    }
    out
}

/// Estimate every `UPDATE` and `DELETE` of `scripts`. Never fails and never takes much longer
/// than [`BUDGET`]: what isn't known by then is [`EstimateOutcome::Unknown`].
pub async fn estimate_writes(
    session: Arc<Session>,
    tab_id: String,
    scripts: Vec<String>,
    values: Vec<FieldValue>,
) -> Vec<WriteEstimate> {
    let questions = Arc::new(questions(&scripts, &values));
    let answers = Arc::new(Mutex::new(Vec::<EstimateOutcome>::new()));
    if questions.iter().any(|q| q.known_reason.is_none()) {
        // A task of its own: when the time is up the answer goes out at once, while the task
        // still ends the transaction it opened. It holds the tab's turn until then, so nothing
        // the person runs can land inside that transaction.
        let (asked, filled) = (Arc::clone(&questions), Arc::clone(&answers));
        let task = tokio::spawn(async move { ask(&session, &tab_id, &asked, &filled).await });
        let _ = tokio::time::timeout(BUDGET, task).await;
    }
    let answers = answers.lock().await;
    questions
        .iter()
        .enumerate()
        .map(|(i, question)| WriteEstimate {
            script: question.script,
            start: question.start,
            outcome: match question.known_reason {
                Some(reason) => unknown(reason),
                None => answers.get(i).cloned().unwrap_or_else(|| unknown(SLOW)),
            },
        })
        .collect()
}

fn unknown(reason: impl Into<String>) -> EstimateOutcome {
    EstimateOutcome::Unknown {
        reason: reason.into(),
    }
}

/// Fill `answers`, one for each question.
async fn ask(
    session: &Session,
    tab_id: &str,
    questions: &[Question],
    answers: &Mutex<Vec<EstimateOutcome>>,
) {
    let deadline = Instant::now() + BUDGET;
    let same_for_all = |reason: String| vec![unknown(reason); questions.len()];

    let turn = session.tab_turn(tab_id);
    // Long enough for an estimate before this one to finish; not for a running query.
    let Ok(_turn) = tokio::time::timeout(BUDGET / 2, turn.lock()).await else {
        *answers.lock().await = same_for_all(BUSY.into());
        return;
    };
    let client = match session.tab_client(tab_id).await {
        Ok(client) => client,
        Err(error) => {
            *answers.lock().await = same_for_all(error.to_string());
            return;
        }
    };
    let in_transaction = match client
        .batch_execute(&format!("SAVEPOINT {SAVEPOINT}"))
        .await
    {
        Ok(()) => true,
        Err(e) if e.code() == Some(&SqlState::NO_ACTIVE_SQL_TRANSACTION) => false,
        Err(e) => {
            let failed = e.code() == Some(&SqlState::IN_FAILED_SQL_TRANSACTION);
            *answers.lock().await = same_for_all(if failed {
                FAILED_TRANSACTION.into()
            } else {
                AppError::from(e).to_string()
            });
            return;
        }
    };

    for question in questions {
        let left = deadline.saturating_duration_since(Instant::now());
        let answer = if question.known_reason.is_some() {
            unknown("")
        } else if left < TOO_LATE {
            unknown(SLOW)
        } else {
            estimate(&client, in_transaction, question, left).await
        };
        answers.lock().await.push(answer);
    }
    if in_transaction {
        // If this fails the connection is gone, and with it the transaction.
        let _ = client
            .batch_execute(&format!("RELEASE SAVEPOINT {SAVEPOINT}"))
            .await;
    }
}

/// Plan one statement in a read-only transaction (or below the savepoint) and undo it.
async fn estimate(
    client: &Client,
    in_transaction: bool,
    question: &Question,
    left: Duration,
) -> EstimateOutcome {
    let millis = left.as_millis().max(1);
    let begin = if in_transaction { "" } else { "BEGIN;" };
    let setup = format!(
        "{begin} SET LOCAL transaction_read_only = on; SET LOCAL statement_timeout = {millis}"
    );
    let result = match client.batch_execute(&setup).await {
        Ok(()) => read_plan(client, question).await,
        Err(error) => Err(error),
    };
    let undo = if in_transaction {
        format!("ROLLBACK TO SAVEPOINT {SAVEPOINT}")
    } else {
        "ROLLBACK".to_owned()
    };
    let _ = client.batch_execute(&undo).await;
    match result {
        Ok(outcome) => outcome,
        Err(e) if e.code() == Some(&SqlState::QUERY_CANCELED) => unknown(SLOW),
        Err(e) => unknown(format!(
            "The server can't plan it: {}.",
            e.as_db_error()
                .map_or_else(|| e.to_string(), |db| db.message().to_owned())
        )),
    }
}

async fn read_plan(
    client: &Client,
    question: &Question,
) -> Result<EstimateOutcome, tokio_postgres::Error> {
    let filled = question.filled.as_ref();
    let statement = filled.map_or(question.text.as_str(), Filled::sql);
    // Prepared, not sent as plain text: the server then takes one statement only, whatever the
    // text holds.
    let explain = client
        .prepare(&format!("EXPLAIN (VERBOSE, FORMAT JSON) {statement}"))
        .await?;
    let params = filled.map(Filled::params).unwrap_or_default();
    if explain.params().len() != params.len() {
        return Ok(unknown("It has parameters without a value."));
    }
    let Some(row) = client.query_opt(&explain, &params).await? else {
        return Ok(unknown("The server gave no plan."));
    };
    let plan = serde_json::from_str(&row.get::<_, Json>(0).0).unwrap_or(Value::Null);
    let mut targets = Vec::new();
    find_targets(&plan, &mut targets);
    if targets.is_empty() {
        return Ok(unknown("The plan doesn't say which rows it changes."));
    }

    let schemas: Vec<&str> = targets.iter().map(|t| t.schema.as_str()).collect();
    let tables: Vec<&str> = targets.iter().map(|t| t.table.as_str()).collect();
    let totals: Vec<Option<f64>> = client
        .query(TOTALS, &[&schemas, &tables])
        .await?
        .iter()
        .map(|row| row.get(0))
        .collect();
    for (target, total) in targets.iter_mut().zip(totals) {
        // The planner corrects an old count by the size of the file now; the count doesn't.
        target.total = total.map(|total| total.max(target.rows));
    }

    let (schemas, tables): (Vec<&str>, Vec<&str>) = targets
        .iter()
        .filter(|t| t.deletes)
        .map(|t| (t.schema.as_str(), t.table.as_str()))
        .unzip();
    let cascades = if tables.is_empty() {
        Vec::new()
    } else {
        client
            .query(CASCADES, &[&schemas, &tables])
            .await?
            .iter()
            .map(|row: &Row| CascadeTable {
                schema: row.get(0),
                table: row.get(1),
            })
            .collect()
    };
    Ok(EstimateOutcome::Rows { targets, cascades })
}

/// The rows of each table as last counted; `NULL` when it never was. A partitioned table has the
/// rows of its partitions.
const TOTALS: &str = "
    SELECT (
        WITH RECURSIVE part(oid) AS (
            SELECT to_regclass(format('%I.%I', t.s, t.n))::oid
            UNION ALL
            SELECT i.inhrelid FROM pg_inherits i JOIN part p ON i.inhparent = p.oid
            JOIN pg_class parent ON parent.oid = p.oid AND parent.relkind = 'p'
        )
        SELECT CASE WHEN count(*) FILTER (WHERE c.reltuples > 0) > 0
                     AND count(*) FILTER (WHERE c.reltuples < 0) = 0
                    THEN sum(c.reltuples)::float8 END
        FROM part JOIN pg_class c ON c.oid = part.oid
        WHERE c.relkind <> 'p'
    )
    FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS t(s, n, place)
    ORDER BY t.place";

/// The tables that lose rows when rows of the given ones are deleted, following
/// `ON DELETE CASCADE` as far as it goes. A table that points at itself is in the list. The
/// partitions of a listed table are not.
const CASCADES: &str = "
    WITH RECURSIVE hit(oid) AS (
        SELECT c.conrelid
        FROM unnest($1::text[], $2::text[]) AS t(s, n)
        JOIN pg_constraint c ON c.confrelid = to_regclass(format('%I.%I', t.s, t.n))
        WHERE c.contype = 'f' AND c.confdeltype = 'c'
        UNION
        SELECT c.conrelid FROM hit JOIN pg_constraint c ON c.confrelid = hit.oid
        WHERE c.contype = 'f' AND c.confdeltype = 'c'
    )
    SELECT n.nspname::text, c.relname::text
    FROM hit JOIN pg_class c ON c.oid = hit.oid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE NOT EXISTS (
        SELECT 1 FROM pg_inherits i JOIN hit parent ON parent.oid = i.inhparent
        WHERE i.inhrelid = hit.oid
    )
    ORDER BY 1, 2";

/// Every `UPDATE` and `DELETE` in the plan, wherever it is (a `WITH` puts them deep inside).
fn find_targets(plan: &Value, out: &mut Vec<WriteTarget>) {
    match plan {
        Value::Array(items) => items.iter().for_each(|item| find_targets(item, out)),
        Value::Object(node) => {
            let operation = node.get("Operation").and_then(Value::as_str);
            if node.get("Node Type").and_then(Value::as_str) == Some("ModifyTable")
                && let Some(deletes) = match operation {
                    Some("Delete") => Some(true),
                    Some("Update") => Some(false),
                    _ => None,
                }
                && let Some(table) = node.get("Relation Name").and_then(Value::as_str)
            {
                // The node itself returns no rows; what feeds it are the rows it changes. An
                // `InitPlan` hanging off it only computes a value.
                let rows = node
                    .get("Plans")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter(|child| {
                        !matches!(
                            child.get("Parent Relationship").and_then(Value::as_str),
                            Some("InitPlan" | "SubPlan")
                        )
                    })
                    .filter_map(|child| child.get("Plan Rows").and_then(Value::as_f64))
                    .sum();
                out.push(WriteTarget {
                    schema: node
                        .get("Schema")
                        .and_then(Value::as_str)
                        .unwrap_or("public")
                        .to_owned(),
                    table: table.to_owned(),
                    deletes,
                    rows,
                    total: None,
                });
            }
            for key in ["Plan", "Plans"] {
                if let Some(inner) = node.get(key) {
                    find_targets(inner, out);
                }
            }
        }
        _ => {}
    }
}

/// A `json` value as its text.
pub(super) struct Json(pub(super) String);

impl<'a> FromSql<'a> for Json {
    fn from_sql(_: &Type, raw: &'a [u8]) -> Result<Self, Box<dyn Error + Sync + Send>> {
        Ok(Self(std::str::from_utf8(raw)?.to_owned()))
    }

    fn accepts(ty: &Type) -> bool {
        *ty == Type::JSON
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn reasons(scripts: &[&str]) -> Vec<(u32, u32, Option<&'static str>)> {
        let scripts: Vec<String> = scripts.iter().map(|s| (*s).to_owned()).collect();
        questions(&scripts, &[])
            .iter()
            .map(|q| (q.script, q.start, q.known_reason))
            .collect()
    }

    #[test]
    fn only_updates_and_deletes_are_asked_about() {
        assert_eq!(
            reasons(&[
                "SELECT 1; DELETE FROM t; INSERT INTO t VALUES (1)",
                "UPDATE t SET a = 1"
            ]),
            [(0, 10, None), (1, 0, None)]
        );
    }

    #[test]
    fn a_statement_that_can_change_what_a_name_means_ends_the_guessing() {
        for before in [
            "SET search_path = other",
            "CREATE TABLE t (a int)",
            "ROLLBACK",
            "DO $$ BEGIN END $$",
            "CALL p()",
            "TRUNCATE t",
            "SELECT set_config('search_path', 'other', false)",
        ] {
            assert_eq!(
                reasons(&["DELETE FROM t", before, "DELETE FROM t"]),
                [(0, 0, None), (2, 0, Some(AFTER_CHANGE))],
                "{before}"
            );
        }
        assert_eq!(
            reasons(&["EXPLAIN ANALYZE DELETE FROM t"]),
            [(0, 0, Some(RUNS_IN_EXPLAIN))]
        );
    }

    #[test]
    fn targets_are_found_wherever_the_plan_has_them() {
        let plan = json!([{ "Plan": {
            "Node Type": "CTE Scan", "Plan Rows": 7,
            "Plans": [
                { "Node Type": "ModifyTable", "Operation": "Delete", "Schema": "sales",
                  "Relation Name": "orders", "Plan Rows": 0, "Parent Relationship": "InitPlan",
                  "Plans": [
                    { "Node Type": "Result", "Plan Rows": 1, "Parent Relationship": "InitPlan" },
                    { "Node Type": "Seq Scan", "Plan Rows": 1204, "Parent Relationship": "Outer" }
                  ] },
                { "Node Type": "ModifyTable", "Operation": "Insert", "Relation Name": "log",
                  "Plans": [{ "Node Type": "Result", "Plan Rows": 1 }] }
            ]
        }}]);
        let mut found = Vec::new();
        find_targets(&plan, &mut found);
        assert_eq!(
            found,
            [WriteTarget {
                schema: "sales".into(),
                table: "orders".into(),
                deletes: true,
                rows: 1204.0,
                total: None,
            }]
        );
    }
}
