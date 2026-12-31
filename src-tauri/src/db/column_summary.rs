//! What is in a column (ANG-177): from the statistics Postgres keeps, which costs nothing, or by
//! reading every row, which only happens when asked for.

use tokio_postgres::Client;
use tokio_postgres::error::SqlState;
use tokio_postgres::types::{ToSql, Type};

use crate::db::introspect;
use crate::db::rows::{find_column, quote_ident, relation, where_clause};
use crate::error::{AppError, AppResult};
use crate::models::column_summary::{
    ColumnStatistics, ColumnSummary, CommonValue, ExactSummary, Histogram, HistogramKind,
    NoStatistics,
};
use crate::models::rows::Filter;
use crate::models::schema::{ColumnInfo, ObjectKind};

const BARS: usize = 20;
const COMMON: usize = 5;
/// Longer values are cut: they are shown on one line.
const LONGEST: usize = 500;
/// Reading every row is given up after this long.
pub const EXACT_TIMEOUT_MS: u32 = 30_000;

/// The types whose values can be put on an axis.
fn axis(base_type: &str) -> Option<HistogramKind> {
    match base_type.split('(').next().unwrap_or(base_type).trim() {
        "smallint" | "integer" | "bigint" | "real" | "double precision" | "numeric" => {
            Some(HistogramKind::Number)
        }
        "date" | "timestamp without time zone" | "timestamp with time zone" => {
            Some(HistogramKind::Date)
        }
        _ => None,
    }
}

/// `value` as a place on the axis.
fn place(kind: HistogramKind, value: &str) -> String {
    match kind {
        HistogramKind::Number => format!("({value})::float8"),
        HistogramKind::Date => format!("EXTRACT(EPOCH FROM {value})::float8"),
    }
}

/// Types that Postgres can't compare: their text stands for them.
fn has_no_order(base_type: &str) -> bool {
    matches!(
        base_type,
        "json" | "xml" | "point" | "line" | "lseg" | "box" | "path" | "polygon" | "circle"
    )
}

fn shorten(text: String, share: f64) -> CommonValue {
    let cut = text.chars().nth(LONGEST).is_some();
    CommonValue {
        text: if cut {
            text.chars().take(LONGEST).collect()
        } else {
            text
        },
        cut,
        share,
    }
}

/// The type of a column as SQL. For a domain, which can be over another one, what it is made of.
async fn plain_type(client: &Client, column: &ColumnInfo) -> AppResult<String> {
    let row = client
        .query_one(
            "WITH RECURSIVE t AS (
                 SELECT oid, typbasetype FROM pg_type WHERE oid = $1
                 UNION ALL
                 SELECT b.oid, b.typbasetype FROM pg_type b JOIN t ON b.oid = t.typbasetype)
             SELECT format_type(oid, NULL) FROM t WHERE typbasetype = 0",
            &[&column.type_oid],
        )
        .await?;
    Ok(row.try_get(0)?)
}

/// Bars of the same width out of what `pg_stats` has: buckets that each hold the same share of
/// the rows, whatever their width, and the common values, which are not in those buckets.
fn even_bars(bounds: &[f64], spread: f64, common: &[(f64, f64)]) -> Option<(f64, f64, Vec<f64>)> {
    let finite = || {
        bounds
            .iter()
            .copied()
            .chain(common.iter().map(|(at, _)| *at))
            .filter(|v| v.is_finite())
    };
    let from = finite().reduce(f64::min)?;
    let to = finite().reduce(f64::max)?;
    if from == to {
        return Some((
            from,
            to,
            vec![spread + common.iter().map(|(_, s)| s).sum::<f64>()],
        ));
    }
    let width = (to - from) / BARS as f64;
    if !width.is_finite() {
        return None;
    }
    let bar_of = |at: f64| (((at - from) / width) as usize).min(BARS - 1);
    let mut bars = vec![0.0; BARS];
    let buckets = bounds.len().saturating_sub(1);
    for pair in bounds.windows(2) {
        let (start, end) = (pair[0], pair[1]);
        let share = spread / buckets as f64;
        if !start.is_finite() || !end.is_finite() {
            continue;
        }
        if start >= end {
            bars[bar_of(start)] += share;
            continue;
        }
        for (i, bar) in bars
            .iter_mut()
            .enumerate()
            .take(bar_of(end) + 1)
            .skip(bar_of(start))
        {
            let left = from + width * i as f64;
            let inside = (end.min(left + width) - start.max(left)).max(0.0);
            *bar += share * inside / (end - start);
        }
    }
    for (at, share) in common.iter().filter(|(at, _)| at.is_finite()) {
        bars[bar_of(*at)] += share;
    }
    Some((from, to, bars))
}

/// What the last ANALYZE found out. The table is not read.
pub async fn column_statistics(
    client: &Client,
    schema: &str,
    table: &str,
    column: &str,
) -> AppResult<ColumnStatistics> {
    let desc = introspect::describe_table(client, schema, table).await?;
    let info = find_column(&desc, column)?;
    if desc.kind == ObjectKind::View {
        return Ok(ColumnStatistics {
            summary: None,
            missing: Some(NoStatistics::View),
            analyzed_at: None,
        });
    }
    let table_row = client
        .query_one(
            "SELECT c.reltuples::float8,
                    (EXTRACT(EPOCH FROM GREATEST(s.last_analyze, s.last_autoanalyze)) * 1000)::float8,
                    s.last_analyze IS NOT NULL OR s.last_autoanalyze IS NOT NULL
                      OR EXISTS (SELECT 1 FROM pg_stats p
                                  WHERE p.schemaname = n.nspname AND p.tablename = c.relname)
               FROM pg_class c
               JOIN pg_namespace n ON n.oid = c.relnamespace
               LEFT JOIN pg_stat_all_tables s ON s.relid = c.oid
              WHERE n.nspname = $1 AND c.relname = $2",
            &[&schema, &table],
        )
        .await?;
    let rows = Some(table_row.get::<_, f64>(0)).filter(|n| *n >= 0.0);
    let analyzed_at: Option<f64> = table_row.get(1);
    let analyzed: bool = table_row.get(2);

    // `inherited`: with the rows of the partitions, as a SELECT reads them too.
    let Some(row) = client
        .query_opt(
            "SELECT null_frac::float8, n_distinct::float8,
                    COALESCE(most_common_vals::text::text[], '{}'),
                    COALESCE(most_common_freqs::float8[], '{}'),
                    COALESCE(histogram_bounds::text::text[], '{}')
               FROM pg_stats
              WHERE schemaname = $1 AND tablename = $2 AND attname = $3
              ORDER BY inherited DESC LIMIT 1",
            &[&schema, &table, &column],
        )
        .await?
    else {
        return Ok(ColumnStatistics {
            summary: None,
            missing: Some(if analyzed {
                NoStatistics::Unknown
            } else {
                NoStatistics::NeverAnalyzed
            }),
            analyzed_at,
        });
    };
    let null_share: f64 = row.get(0);
    let n_distinct: f64 = row.get(1);
    let mut common: Vec<String> = row.get(2);
    let shares: Vec<f64> = row.get(3);
    let bounds: Vec<String> = row.get(4);

    let base = plain_type(client, info).await?;
    let values: Vec<&String> = bounds.iter().chain(&common).collect();
    let mut smallest = None;
    let mut largest = None;
    let mut histogram = None;
    if !values.is_empty() && !has_no_order(&base) {
        let kind = axis(&base);
        let spot = kind.map_or_else(|| "NULL::float8".to_owned(), |k| place(k, "v"));
        // The type comes from the catalog, the values are bound. `ORDER BY v` alone would sort
        // by the text that is selected: 1, 10, 9.
        let found = client
            .query_one(
                &format!(
                    "WITH s AS (SELECT o, t::{} AS v FROM unnest($1::text[]) WITH ORDINALITY u(t, o))
                     SELECT (SELECT v::text FROM s ORDER BY s.v LIMIT 1),
                            (SELECT v::text FROM s ORDER BY s.v DESC LIMIT 1),
                            ARRAY(SELECT {spot} FROM s ORDER BY o),
                            ARRAY(SELECT v::text FROM s ORDER BY o)",
                    base
                ),
                &[&values],
            )
            .await?;
        // As a cell shows it: in an array a boolean is written `t`.
        common = found.get::<_, Vec<String>>(3).split_off(bounds.len());
        smallest = found.get(0);
        largest = found.get(1);
        if let Some(kind) = kind {
            let places: Vec<f64> = found.get(2);
            let (in_buckets, points) = places.split_at(bounds.len());
            let points: Vec<(f64, f64)> = points.iter().copied().zip(shares.clone()).collect();
            let spread = (1.0 - null_share - shares.iter().sum::<f64>()).max(0.0);
            let spread = if in_buckets.is_empty() { 0.0 } else { spread };
            histogram = even_bars(in_buckets, spread, &points).map(|(from, to, bars)| Histogram {
                kind,
                from,
                to,
                bars,
            });
        }
    }
    Ok(ColumnStatistics {
        summary: Some(ColumnSummary {
            rows,
            null_share,
            // Below zero it is a share of the rows, which goes on being right as they grow.
            distinct: if n_distinct > 0.0 {
                Some(n_distinct)
            } else if n_distinct < 0.0 {
                rows.map(|n| (-n_distinct * n).round())
            } else {
                None
            },
            smallest,
            largest,
            common: common
                .into_iter()
                .zip(shares)
                .take(COMMON)
                .map(|(text, share)| shorten(text, share))
                .collect(),
            histogram,
        }),
        missing: None,
        analyzed_at,
    })
}

/// Read every row that the filter leaves, once, for at most `timeout_ms`. The client is the
/// tab's own: stopping it is cancelling that tab.
pub async fn summarize(
    client: &Client,
    schema: &str,
    table: &str,
    column: &str,
    filters: &[Filter],
    raw_where: Option<&str>,
    timeout_ms: u32,
) -> AppResult<ExactSummary> {
    let desc = introspect::describe_table(client, schema, table).await?;
    let info = find_column(&desc, column)?;
    let base = plain_type(client, info).await?;
    let mut params = Vec::new();
    let (where_sql, _) = where_clause(&desc, filters, raw_where, &mut params)?;
    let name = quote_ident(&info.name);
    let value = if has_no_order(&base) {
        format!("{name}::text")
    } else {
        name
    };
    let kind = axis(&base);
    let spot = kind.map_or_else(|| "NULL::float8".to_owned(), |k| place(k, "v"));
    let sql = format!(
        "WITH g AS MATERIALIZED (
             SELECT {value} AS v, count(*) AS n FROM {}{where_sql} GROUP BY 1),
         p AS (SELECT x, n FROM (SELECT {spot} AS x, n FROM g WHERE v IS NOT NULL) AS q
                WHERE x > '-Infinity' AND x < 'Infinity'),
         b AS (SELECT min(x) AS lo, max(x) AS hi FROM p),
         w AS (SELECT CASE WHEN b.lo = b.hi THEN 1
                           ELSE LEAST(width_bucket(p.x, b.lo, b.hi, {BARS}), {BARS}) END AS i,
                      sum(p.n)::float8 AS n
                 FROM p, b GROUP BY 1),
         c AS (SELECT v, n, row_number() OVER (ORDER BY n DESC, v) AS o
                 FROM g WHERE v IS NOT NULL AND n > 1 ORDER BY n DESC, v LIMIT {COMMON})
         SELECT (SELECT COALESCE(sum(n), 0)::float8 FROM g),
                (SELECT COALESCE(sum(n), 0)::float8 FROM g WHERE v IS NULL),
                (SELECT count(v)::float8 FROM g),
                (SELECT left(v::text, {LONGEST}) FROM g WHERE v IS NOT NULL ORDER BY g.v LIMIT 1),
                (SELECT left(v::text, {LONGEST}) FROM g WHERE v IS NOT NULL ORDER BY g.v DESC LIMIT 1),
                ARRAY(SELECT left(v::text, {LONGEST} + 1) FROM c ORDER BY o),
                ARRAY(SELECT n::float8 FROM c ORDER BY o),
                (SELECT lo FROM b), (SELECT hi FROM b),
                ARRAY(SELECT i FROM w ORDER BY i), ARRAY(SELECT n FROM w ORDER BY i)",
        relation(&desc),
    );
    let bound: Vec<(&(dyn ToSql + Sync), Type)> = params
        .iter()
        .map(|p| (p as &(dyn ToSql + Sync), Type::TEXT))
        .collect();
    client
        .batch_execute(&format!(
            "BEGIN READ ONLY; SET LOCAL statement_timeout = {timeout_ms}"
        ))
        .await?;
    let started = std::time::Instant::now();
    let result = client.query_typed(&sql, &bound).await;
    let _ = client.batch_execute("ROLLBACK").await;
    let rows = match result {
        // The same code for both: who was it?
        Err(e) if e.code() == Some(&SqlState::QUERY_CANCELED) => {
            return Ok(if started.elapsed().as_millis() >= u128::from(timeout_ms) {
                ExactSummary::TimedOut
            } else {
                ExactSummary::Stopped
            });
        }
        other => other?,
    };
    let row = rows
        .first()
        .ok_or_else(|| AppError::Internal("the summary returned no row".into()))?;
    let total: f64 = row.try_get(0)?;
    let share = |n: f64| if total > 0.0 { n / total } else { 0.0 };
    let common: Vec<String> = row.try_get(5)?;
    let counts: Vec<f64> = row.try_get(6)?;
    let ends: (Option<f64>, Option<f64>) = (row.try_get(7)?, row.try_get(8)?);
    let places: Vec<i32> = row.try_get(9)?;
    let sums: Vec<f64> = row.try_get(10)?;
    let histogram = match (kind, ends) {
        (Some(kind), (Some(from), Some(to))) => {
            let mut bars = vec![0.0; if from == to { 1 } else { BARS }];
            for (place, n) in places.iter().zip(&sums) {
                let at = usize::try_from(place - 1).unwrap_or(0);
                if let Some(bar) = bars.get_mut(at) {
                    *bar += share(*n);
                }
            }
            Some(Histogram {
                kind,
                from,
                to,
                bars,
            })
        }
        _ => None,
    };
    Ok(ExactSummary::Done {
        summary: ColumnSummary {
            rows: Some(total),
            null_share: share(row.try_get(1)?),
            distinct: Some(row.try_get(2)?),
            smallest: row.try_get(3)?,
            largest: row.try_get(4)?,
            common: common
                .into_iter()
                .zip(counts)
                .map(|(text, n)| shorten(text, share(n)))
                .collect(),
            histogram,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sum(bars: &[f64]) -> f64 {
        bars.iter().sum()
    }

    #[test]
    fn buckets_of_the_same_share_become_bars_of_the_same_width() {
        // Half of the rows lie between 0 and 10, the other half between 10 and 100.
        let (from, to, bars) = even_bars(&[0.0, 10.0, 100.0], 1.0, &[]).unwrap();
        assert_eq!((from, to, bars.len()), (0.0, 100.0, BARS));
        assert!((sum(&bars) - 1.0).abs() < 1e-9);
        assert!((bars[0] - 0.25).abs() < 1e-9, "{bars:?}");
        assert!((bars[19] - 0.5 / 18.0).abs() < 1e-9, "{bars:?}");
    }

    #[test]
    fn common_values_are_put_where_they_are() {
        let (_, _, bars) = even_bars(&[0.0, 100.0], 0.4, &[(100.0, 0.5), (50.0, 0.1)]).unwrap();
        assert!((sum(&bars) - 1.0).abs() < 1e-9);
        assert!((bars[19] - 0.52).abs() < 1e-9, "{bars:?}");
        assert!((bars[10] - 0.12).abs() < 1e-9, "{bars:?}");
    }

    #[test]
    fn one_value_is_one_bar_and_infinity_is_left_out() {
        assert_eq!(
            even_bars(&[], 0.0, &[(7.0, 0.9)]),
            Some((7.0, 7.0, vec![0.9]))
        );
        let (from, to, _) = even_bars(&[f64::NEG_INFINITY, 1.0, 3.0], 1.0, &[]).unwrap();
        assert_eq!((from, to), (1.0, 3.0));
        assert_eq!(even_bars(&[], 0.0, &[(f64::NAN, 1.0)]), None);
        assert_eq!(even_bars(&[-1.7e308, 1.7e308], 1.0, &[]), None);
    }

    #[test]
    fn numbers_and_dates_have_an_axis() {
        assert_eq!(axis("numeric(12,2)"), Some(HistogramKind::Number));
        assert_eq!(axis("timestamp with time zone"), Some(HistogramKind::Date));
        for other in ["text", "uuid", "interval", "money", "integer[]"] {
            assert_eq!(axis(other), None, "{other}");
        }
    }

    #[test]
    fn a_long_value_is_cut_between_characters() {
        let long = shorten("ស".repeat(LONGEST + 1), 0.1);
        assert!(long.cut);
        assert_eq!(long.text.chars().count(), LONGEST);
        assert!(!shorten("ស".repeat(LONGEST), 0.1).cut);
    }
}
