//! Comparing two tables by primary key, for real (see `common`): across two databases, in pages,
//! with NULLs, composite and text keys, a filter, the row cap, and the refusals.

mod common;

use angkordb_lib::db::data_compare::{self, DataCompareJob};
use angkordb_lib::db::session::Session;
use angkordb_lib::error::AppError;
use angkordb_lib::models::data_compare::{
    CompareSource, CompareTarget, DataCompareRequest, DataCompareState, DataCompareStatus,
    DifferenceKind,
};
use common::{Scratch, open_or_skip, run_all};

const SOURCE: &str = r#"
CREATE TABLE people (id int PRIMARY KEY, name text, age int, note text);
INSERT INTO people VALUES
  (1, 'Dara', 30, 'a'), (2, 'Sok', 42, 'b'), (3, 'Vanna', 25, NULL),
  (4, 'Lina', 33, NULL), (6, 'Same', 1, 'z');
CREATE TABLE nokey (v text);
CREATE VIEW people_view AS SELECT * FROM people;
CREATE TABLE tagged (a int, b text, v text, PRIMARY KEY (a, b));
INSERT INTO tagged VALUES (1, 'B', 'x'), (1, 'a', 'y'), (2, 'a', 'z'), (10, 'a', 'w');
CREATE TABLE lots (id int PRIMARY KEY, v int);
INSERT INTO lots SELECT g, g FROM generate_series(1, 1000) g;
CREATE TABLE many (id int PRIMARY KEY, v int);
INSERT INTO many SELECT g, g FROM generate_series(1, 100) g;
CREATE TABLE wide (id int PRIMARY KEY, v int);
INSERT INTO wide SELECT g, g FROM generate_series(1, 300) g;
CREATE TABLE nums (n numeric PRIMARY KEY, v text);
INSERT INTO nums VALUES (-10.5, 'a'), (-3, 'b'), (0, 'c'), (2, 'd'), (9, 'e'), (10, 'f'), (100.25, 'g');
CREATE TABLE moments (at timestamptz PRIMARY KEY, v text);
INSERT INTO moments VALUES ('2024-01-01 00:00:00+00', 'a'), ('2024-01-01 09:30:00.5+00', 'b'),
  ('2024-06-01 12:00:00+00', 'c');
"#;

// Row 2 changed, 3 gone, 4 now '' instead of NULL, 5 new, 6 the same.
const TARGET: &str = r#"
CREATE TABLE people (id numeric PRIMARY KEY, name text, age int, note text);
INSERT INTO people VALUES
  (1, 'Dara', 30, 'a'), (2, 'Sok Chan', 42, 'b'), (4, 'Lina', 33, ''),
  (5, 'Neang', 20, 'n'), (6, 'Same', 1, 'z');
CREATE TABLE tagged (a int, b text, v text, PRIMARY KEY (a, b));
INSERT INTO tagged VALUES (1, 'B', 'x'), (1, 'a', 'changed'), (3, 'a', 'new'), (10, 'a', 'w');
CREATE TABLE lots (id int PRIMARY KEY, v int);
INSERT INTO lots SELECT g, g FROM generate_series(1, 1200) g;
CREATE TABLE many (id int PRIMARY KEY, v int);
INSERT INTO many SELECT g, CASE WHEN g % 7 = 0 THEN -g ELSE g END FROM generate_series(1, 100) g
  WHERE g % 11 <> 0;
INSERT INTO many VALUES (101, 1), (205, 1);
CREATE TABLE wide (id int PRIMARY KEY, v int);
INSERT INTO wide SELECT g, g + 1 FROM generate_series(1, 300) g;
CREATE TABLE nums (n numeric PRIMARY KEY, v text);
INSERT INTO nums VALUES (-10.5, 'a'), (-3, 'b'), (0, 'x'), (9, 'e'), (10, 'f'), (100.25, 'g'), (1000, 'h');
SET TimeZone = 'Asia/Phnom_Penh';
CREATE TABLE moments (at timestamptz PRIMARY KEY, v text);
INSERT INTO moments VALUES ('2024-01-01 07:00:00+07', 'a'), ('2024-01-01 16:30:00.5+07', 'B'),
  ('2024-06-02 00:00:00+07', 'd');
"#;

struct Pair {
    admin: Session,
    source_db: Scratch,
    target_db: Scratch,
    source: Session,
    target: Session,
}

async fn pair(label: &str) -> Option<Pair> {
    let admin = open_or_skip().await?;
    let source_db = Scratch::create(&admin, &format!("dc_{label}_a")).await;
    let target_db = Scratch::create(&admin, &format!("dc_{label}_b")).await;
    let source = source_db.open().await;
    let target = target_db.open().await;
    run_all(&source, SOURCE, &[]).await.unwrap();
    run_all(&target, TARGET, &[]).await.unwrap();
    Some(Pair {
        admin,
        source_db,
        target_db,
        source,
        target,
    })
}

impl Pair {
    async fn done(self) {
        drop(self.source);
        drop(self.target);
        self.source_db.drop_it(&self.admin).await;
        self.target_db.drop_it(&self.admin).await;
    }
}

fn request(table: &str, key: &[&str], columns: &[&str]) -> DataCompareRequest {
    DataCompareRequest {
        source: CompareSource {
            schema: "public".into(),
            table: table.into(),
        },
        target: CompareTarget {
            connection_id: "target".into(),
            schema: "public".into(),
            table: table.into(),
        },
        key: key.iter().map(|s| (*s).to_owned()).collect(),
        columns: columns.iter().map(|s| (*s).to_owned()).collect(),
        filter: String::new(),
        max_rows: None,
        page_size: None,
        max_differences: None,
    }
}

async fn compare(pair: &Pair, request: &DataCompareRequest) -> Result<DataCompareStatus, AppError> {
    let job = DataCompareJob::new(&uuid::Uuid::new_v4().to_string(), "target".into());
    let result = data_compare::run(&pair.source, &pair.target, &job, request).await;
    job.finish(match &result {
        Ok(()) => Ok(()),
        Err(e) => Err(AppError::Internal(e.message())),
    });
    result.map(|()| job.snapshot())
}

fn cells(values: &[Option<&str>]) -> Option<Vec<Option<String>>> {
    Some(values.iter().map(|v| v.map(str::to_owned)).collect())
}

#[tokio::test]
async fn rows_are_matched_by_key_across_two_databases() {
    let Some(pair) = pair("basic").await else {
        return;
    };
    // The source key is an int and the target's a numeric: they are matched as numbers.
    let status = compare(&pair, &request("people", &["id"], &["name", "age", "note"]))
        .await
        .unwrap();
    assert_eq!(status.state, DataCompareState::Done);
    assert_eq!(
        (
            status.only_source,
            status.only_target,
            status.changed,
            status.same
        ),
        (1, 1, 2, 2)
    );
    assert_eq!((status.source_read, status.target_read), (5, 5));
    assert_eq!(status.key_columns, ["id"]);
    assert_eq!(status.columns, ["name", "age", "note"]);
    assert_eq!(status.stopped_at, None);
    assert_eq!(status.more_differences, 0);

    let by_key = |key: &str| {
        status
            .differences
            .iter()
            .find(|d| d.key == [key])
            .unwrap_or_else(|| panic!("no difference for {key}"))
    };
    // Changed: both sides' values are there.
    let two = by_key("2");
    assert_eq!(two.kind, DifferenceKind::Changed);
    assert_eq!(two.source, cells(&[Some("Sok"), Some("42"), Some("b")]));
    assert_eq!(
        two.target,
        cells(&[Some("Sok Chan"), Some("42"), Some("b")])
    );
    // Only on one side: that side's values, none from the other.
    let three = by_key("3");
    assert_eq!(three.kind, DifferenceKind::OnlySource);
    assert_eq!(three.source, cells(&[Some("Vanna"), Some("25"), None]));
    assert_eq!(three.target, None);
    let five = by_key("5");
    assert_eq!(five.kind, DifferenceKind::OnlyTarget);
    assert_eq!(five.source, None);
    assert_eq!(five.target, cells(&[Some("Neang"), Some("20"), Some("n")]));
    // NULL is not the empty string.
    let four = by_key("4");
    assert_eq!(four.kind, DifferenceKind::Changed);
    assert_eq!(four.source, cells(&[Some("Lina"), Some("33"), None]));
    assert_eq!(four.target, cells(&[Some("Lina"), Some("33"), Some("")]));
    pair.done().await;
}

#[tokio::test]
async fn only_the_chosen_columns_count_and_none_means_presence() {
    let Some(pair) = pair("columns").await else {
        return;
    };
    // Without `name` row 2 is the same.
    let status = compare(&pair, &request("people", &["id"], &["age"]))
        .await
        .unwrap();
    assert_eq!(status.changed, 0);
    assert_eq!(
        (status.only_source, status.only_target, status.same),
        (1, 1, 4)
    );
    // With no columns only presence is compared, and no values are kept.
    let status = compare(&pair, &request("people", &["id"], &[]))
        .await
        .unwrap();
    assert_eq!((status.changed, status.same), (0, 4));
    let gone = status
        .differences
        .iter()
        .find(|d| d.kind == DifferenceKind::OnlySource)
        .unwrap();
    assert_eq!(gone.source, cells(&[]));
    pair.done().await;
}

#[tokio::test]
async fn a_composite_text_key_is_merged_in_byte_order_whatever_the_page_size() {
    let Some(pair) = pair("composite").await else {
        return;
    };
    // 'B' < 'a' by bytes; 2 < 10 as numbers.
    for page_size in [1, 2, 3, 5_000] {
        let mut req = request("tagged", &["a", "b"], &["v"]);
        req.page_size = Some(page_size);
        let status = compare(&pair, &req).await.unwrap();
        assert_eq!(
            (
                status.only_source,
                status.only_target,
                status.changed,
                status.same
            ),
            (1, 1, 1, 2),
            "page size {page_size}"
        );
        let keys: Vec<_> = status.differences.iter().map(|d| d.key.join("/")).collect();
        assert_eq!(keys, ["1/a", "2/a", "3/a"], "page size {page_size}");
    }
    pair.done().await;
}

#[tokio::test]
async fn pages_make_no_difference_to_the_result() {
    let Some(pair) = pair("pages").await else {
        return;
    };
    let whole = compare(&pair, &request("many", &["id"], &["v"]))
        .await
        .unwrap();
    // Gaps (every 11th row missing in the target), changes (every 7th) and two extras.
    assert!(whole.only_source > 5 && whole.changed > 5 && whole.only_target == 2);
    for page_size in [1, 7, 10, 11, 99, 100, 101] {
        let mut req = request("many", &["id"], &["v"]);
        req.page_size = Some(page_size);
        let paged = compare(&pair, &req).await.unwrap();
        assert_eq!(
            (
                paged.only_source,
                paged.only_target,
                paged.changed,
                paged.same
            ),
            (
                whole.only_source,
                whole.only_target,
                whole.changed,
                whole.same
            ),
            "page size {page_size}"
        );
        let keys = |s: &DataCompareStatus| -> Vec<(String, DifferenceKind)> {
            s.differences
                .iter()
                .map(|d| (d.key.join(","), d.kind))
                .collect()
        };
        assert_eq!(keys(&paged), keys(&whole), "page size {page_size}");
    }
    pair.done().await;
}

#[tokio::test]
async fn the_filter_applies_to_both_tables() {
    let Some(pair) = pair("filter").await else {
        return;
    };
    let mut req = request("people", &["id"], &["name"]);
    req.filter = "id >= 4".into();
    let status = compare(&pair, &req).await.unwrap();
    // 4 and 6 are the same, 5 only in the target; 1 to 3 are not looked at.
    assert_eq!(
        (
            status.only_source,
            status.only_target,
            status.changed,
            status.same
        ),
        (0, 1, 0, 2)
    );
    assert_eq!((status.source_read, status.target_read), (2, 3));
    req.filter = "id > 1; DROP TABLE people".into();
    assert!(compare(&pair, &req).await.is_err());
    pair.done().await;
}

#[tokio::test]
async fn the_row_cap_stops_the_merge_without_inventing_differences() {
    let Some(pair) = pair("cap").await else {
        return;
    };
    // The target has 200 more rows than the source; capped at 400 rows neither side is finished.
    let mut req = request("lots", &["id"], &["v"]);
    req.max_rows = Some(400);
    let status = compare(&pair, &req).await.unwrap();
    assert_eq!(status.stopped_at, Some(400));
    assert_eq!(
        (status.only_source, status.only_target, status.changed),
        (0, 0, 0)
    );
    assert_eq!(status.same, 400);
    // Uncapped, the extra rows of the target are found.
    let status = compare(&pair, &request("lots", &["id"], &["v"]))
        .await
        .unwrap();
    assert_eq!(status.stopped_at, None);
    assert_eq!((status.only_target, status.same), (200, 1000));
    // A cap that is exactly the size of the smaller table does not say "stopped" for it, but the
    // bigger side has more, so the merge still stops there.
    let mut req = request("lots", &["id"], &["v"]);
    req.max_rows = Some(1000);
    let status = compare(&pair, &req).await.unwrap();
    assert_eq!(status.stopped_at, Some(1000));
    assert_eq!((status.only_target, status.same), (0, 1000));
    pair.done().await;
}

#[tokio::test]
async fn only_the_first_differences_are_kept_with_their_values() {
    let Some(pair) = pair("keep").await else {
        return;
    };
    let mut req = request("wide", &["id"], &["v"]);
    req.max_differences = Some(10);
    let status = compare(&pair, &req).await.unwrap();
    // Every one of the 300 rows differs.
    assert_eq!(status.changed, 300);
    assert_eq!(status.differences.len(), 10);
    assert_eq!(status.more_differences, 290);
    let first = status.differences.first().unwrap();
    assert_eq!(first.key, ["1"]);
    assert_eq!(first.source, cells(&[Some("1")]));
    assert_eq!(first.target, cells(&[Some("2")]));
    pair.done().await;
}

#[tokio::test]
async fn a_pair_that_can_not_be_matched_is_refused_with_the_reason() {
    let Some(pair) = pair("refuse").await else {
        return;
    };
    let message = |e: AppError| e.message();
    let no_key = compare(&pair, &request("nokey", &["v"], &[]))
        .await
        .unwrap_err();
    assert!(message(no_key).contains("no primary key"));
    let wrong_key = compare(&pair, &request("people", &["name"], &["age"]))
        .await
        .unwrap_err();
    assert!(message(wrong_key).contains("primary key of public.people is (id)"));
    let view = compare(&pair, &request("people_view", &["id"], &[]))
        .await
        .unwrap_err();
    assert!(message(view).contains("not a table"));
    let missing = compare(&pair, &request("people", &["id"], &["nope"]))
        .await
        .unwrap_err();
    assert!(message(missing).contains("no column nope"));
    let absent = compare(&pair, &request("ghosts", &["id"], &[]))
        .await
        .unwrap_err();
    assert!(message(absent).contains("doesn't exist"));
    let empty = compare(&pair, &request("people", &[], &[]))
        .await
        .unwrap_err();
    assert!(message(empty).contains("primary key"));
    pair.done().await;
}

#[tokio::test]
async fn a_cancelled_comparison_stops_and_says_so() {
    let Some(pair) = pair("cancel").await else {
        return;
    };
    let job = DataCompareJob::new("cancelled", "target".into());
    job.cancel();
    let result = data_compare::run(
        &pair.source,
        &pair.target,
        &job,
        &request("lots", &["id"], &["v"]),
    )
    .await;
    job.finish(result);
    let status = job.snapshot();
    assert_eq!(status.state, DataCompareState::Cancelled);
    assert_eq!(status.same, 0);
    pair.done().await;
}

#[tokio::test]
async fn numbers_and_moments_are_merged_in_their_own_order() {
    let Some(pair) = pair("typed").await else {
        return;
    };
    // As text 10 < 2 and 100.25 < 9; as numbers they are not.
    for page_size in [1, 2, 5_000] {
        let mut req = request("nums", &["n"], &["v"]);
        req.page_size = Some(page_size);
        let status = compare(&pair, &req).await.unwrap();
        let found: Vec<_> = status
            .differences
            .iter()
            .map(|d| (d.key[0].as_str(), d.kind))
            .collect();
        assert_eq!(
            found,
            [
                ("0", DifferenceKind::Changed),
                ("2", DifferenceKind::OnlySource),
                ("1000", DifferenceKind::OnlyTarget)
            ],
            "page size {page_size}"
        );
        assert_eq!(status.same, 5, "page size {page_size}");
    }
    // The same instants written in another time zone are the same; the changed one and the
    // two that are on one side only are found.
    for page_size in [1, 5_000] {
        let mut req = request("moments", &["at"], &["v"]);
        req.page_size = Some(page_size);
        let status = compare(&pair, &req).await.unwrap();
        assert_eq!(
            (
                status.only_source,
                status.only_target,
                status.changed,
                status.same
            ),
            (1, 1, 1, 1),
            "page size {page_size}"
        );
    }
    pair.done().await;
}
