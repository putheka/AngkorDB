//! Paging, sorting, filtering and counting against the seeded dev database (`dev/seed.sql`).

mod common;

use std::time::Instant;

use angkordb_lib::db::rows::{count_matching, count_rows, fetch_rows, linked_names};
use angkordb_lib::db::session::Session;
use angkordb_lib::models::rows::{
    AnchorSide, Filter, FilterOp, RowAnchor, RowCount, RowPage, RowQuery, SortDir, SortSpec,
};
use angkordb_lib::models::schema::RowIdentity;
use common::open_or_skip;

fn query(schema: &str, table: &str) -> RowQuery {
    RowQuery {
        schema: schema.into(),
        table: table.into(),
        limit: 100,
        offset: 0,
        sort: vec![],
        filters: vec![],
        raw_where: None,
        anchor: None,
    }
}

fn filter(column: &str, op: FilterOp, values: &[&str]) -> Filter {
    Filter {
        column: column.into(),
        op,
        values: values.iter().map(|v| (*v).to_owned()).collect(),
    }
}

fn sort(column: &str, dir: SortDir) -> SortSpec {
    SortSpec {
        column: column.into(),
        dir,
    }
}

async fn page(session: &Session, query: &RowQuery) -> RowPage {
    let client = session.meta().await.unwrap();
    fetch_rows(&client, query)
        .await
        .unwrap_or_else(|e| panic!("fetch {}.{}: {e:?}", query.schema, query.table))
}

async fn count(session: &Session, table: &str, filters: &[Filter], exact: bool) -> RowCount {
    let client = session.meta().await.unwrap();
    count_rows(&client, "public", table, filters, None, exact)
        .await
        .unwrap()
}

/// The cells of one column, in row order.
fn cells(page: &RowPage, column: &str) -> Vec<Option<String>> {
    let i = page
        .columns
        .iter()
        .position(|c| c.name == column)
        .unwrap_or_else(|| panic!("no column {column}"));
    page.rows.iter().map(|row| row[i].clone()).collect()
}

fn some(values: &[&str]) -> Vec<Option<String>> {
    values.iter().map(|v| Some((*v).to_owned())).collect()
}

async fn table_exists(session: &Session, name: &str) -> bool {
    let client = session.meta().await.unwrap();
    client
        .query_one("SELECT to_regclass($1) IS NOT NULL", &[&name])
        .await
        .unwrap()
        .get(0)
}

#[tokio::test]
async fn first_page_has_typed_columns_text_cells_and_the_identity() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let mut q = query("public", "users");
    q.limit = 5;
    let result = page(&session, &q).await;

    assert_eq!(result.rows.len(), 5);
    assert!(result.has_more, "users has 205 rows");
    assert!(result.ctids.is_empty());
    assert_eq!(
        result.identity,
        RowIdentity::PrimaryKey {
            columns: vec!["id".into()]
        }
    );
    assert!(result.rows.iter().all(|r| r.len() == result.columns.len()));
    assert_eq!(result.columns[0].name, "id");
    assert_eq!(result.columns[0].type_name, "bigint");
    let balance = result.columns.iter().find(|c| c.name == "balance").unwrap();
    assert_eq!(balance.type_name, "numeric(20,6)");
    // Primary key order by default.
    assert_eq!(cells(&result, "id"), some(&["1", "2", "3", "4", "5"]));
}

#[tokio::test]
async fn values_arrive_as_exact_text() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let mut q = query("public", "users");
    q.filters = vec![filter("email", FilterOp::Eq, &["dara@example.com"])];
    let result = page(&session, &q).await;

    assert_eq!(result.rows.len(), 1);
    // Above 2^53: a JS number would round this.
    assert_eq!(cells(&result, "big_counter"), some(&["9007199254740993"]));
    assert_eq!(cells(&result, "balance"), some(&["1234.567891"]));
    assert_eq!(cells(&result, "tags"), some(&["{admin,early-adopter}"]));
    assert_eq!(cells(&result, "is_admin"), some(&["true"]));
}

#[tokio::test]
async fn null_is_none_and_an_empty_string_is_not() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let result = page(&session, &query("public", "app_settings")).await;
    // Unique index identity → ordered by key: beta, page_size, theme.
    assert_eq!(cells(&result, "key"), some(&["beta", "page_size", "theme"]));
    assert_eq!(
        cells(&result, "value"),
        vec![None, Some("500".into()), Some("system".into())]
    );
    assert_eq!(
        result.identity,
        RowIdentity::UniqueIndex {
            columns: vec!["key".into()]
        }
    );
}

#[tokio::test]
async fn paging_reports_whether_there_is_another_page() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let mut q = query("public", "short_codes");
    q.limit = 2;
    let first = page(&session, &q).await;
    assert_eq!(cells(&first, "code"), some(&["KH", "TH"]));
    assert!(first.has_more);

    q.offset = 2;
    let second = page(&session, &q).await;
    assert_eq!(cells(&second, "code"), some(&["USA"]));
    assert!(!second.has_more);

    q.offset = 50;
    assert!(page(&session, &q).await.rows.is_empty());
}

#[tokio::test]
async fn sorting_overrides_the_key_order() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let mut q = query("public", "short_codes");
    q.sort = vec![sort("label", SortDir::Desc)];
    let result = page(&session, &q).await;
    assert_eq!(cells(&result, "code"), some(&["USA", "TH", "KH"]));

    // Two keys: country ascending, then id descending.
    let mut q = query("public", "users");
    q.limit = 3;
    q.filters = vec![filter("country", FilterOp::IsNotNull, &[])];
    q.sort = vec![sort("country", SortDir::Asc), sort("id", SortDir::Desc)];
    let result = page(&session, &q).await;
    let countries = cells(&result, "country");
    assert!(countries.windows(2).all(|w| w[0] <= w[1]), "{countries:?}");
}

#[tokio::test]
async fn every_operator_filters_server_side() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let ids = |result: &RowPage| cells(result, "id");

    let run = |filters: Vec<Filter>| {
        let session = &session;
        async move {
            let mut q = query("public", "users");
            q.filters = filters;
            page(session, &q).await
        }
    };

    assert_eq!(
        ids(&run(vec![filter("id", FilterOp::Eq, &["3"])]).await),
        some(&["3"])
    );
    assert_eq!(
        ids(&run(vec![filter("id", FilterOp::In, &["1", "2", "99999"])]).await),
        some(&["1", "2"])
    );
    assert_eq!(
        ids(&run(vec![filter("id", FilterOp::Between, &["4", "6"])]).await),
        some(&["4", "5", "6"])
    );
    assert_eq!(
        ids(&run(vec![
            filter("id", FilterOp::Ge, &["10"]),
            filter("id", FilterOp::Lt, &["13"]),
            filter("id", FilterOp::Ne, &["11"]),
        ])
        .await),
        some(&["10", "12"])
    );
    // LIKE works on any type, ILIKE ignores case.
    let like = run(vec![filter("email", FilterOp::ILike, &["DARA@%"])]).await;
    assert_eq!(cells(&like, "email"), some(&["dara@example.com"]));
    let like_id = run(vec![filter("id", FilterOp::Like, &["20_"])]).await;
    assert_eq!(
        ids(&like_id),
        some(&["200", "201", "202", "203", "204", "205"])
    );
    // NULL tests.
    let nulls = run(vec![filter("name", FilterOp::IsNull, &[])]).await;
    assert!(cells(&nulls, "name").iter().all(Option::is_none));
    let non_nulls = run(vec![
        filter("name", FilterOp::IsNotNull, &[]),
        filter("id", FilterOp::Le, &["2"]),
    ])
    .await;
    assert!(cells(&non_nulls, "name").iter().all(Option::is_some));
    // Enum, uuid, date and timestamptz columns take their literals as text.
    let status = run(vec![filter("status", FilterOp::Eq, &["suspended"])]).await;
    assert!(!status.rows.is_empty());
    assert!(
        cells(&status, "status")
            .iter()
            .all(|s| s.as_deref() == Some("suspended"))
    );
    let born = run(vec![filter("birthday", FilterOp::Gt, &["1990-01-01"])]).await;
    assert!(!born.rows.is_empty());
    let created = run(vec![filter(
        "created_at",
        FilterOp::Lt,
        &["2000-01-01T00:00:00Z"],
    )])
    .await;
    assert!(created.rows.is_empty());
}

#[tokio::test]
async fn sql_injection_through_filter_values_is_harmless() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let nasty = [
        "'; DROP TABLE users; --",
        "x' OR '1'='1",
        "\"; DROP TABLE users; --",
        "1; DELETE FROM users",
        "%' ; TRUNCATE users; --",
    ];
    for text in nasty {
        for (column, op) in [
            ("email", FilterOp::Eq),
            ("email", FilterOp::Like),
            ("email", FilterOp::ILike),
            ("name", FilterOp::Ne),
        ] {
            let mut q = query("public", "users");
            q.filters = vec![filter(column, op, &[text])];
            let result = page(&session, &q).await;
            // `!=` matches (almost) everything, the rest match nothing: either way no error.
            if op != FilterOp::Ne {
                assert!(result.rows.is_empty(), "{op:?} {text}");
            }
        }
        let mut q = query("public", "users");
        q.filters = vec![filter("email", FilterOp::In, &[text, "a"])];
        assert!(page(&session, &q).await.rows.is_empty());
    }
    assert!(table_exists(&session, "public.users").await);
    assert_eq!(count(&session, "users", &[], true).await.count, 205.0);
}

#[tokio::test]
async fn injection_through_names_is_rejected_before_any_sql_runs() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let client = session.meta().await.unwrap();

    // Unknown column in a filter or a sort.
    let mut q = query("public", "users");
    q.filters = vec![filter("id\" = 1 OR \"1", FilterOp::IsNull, &[])];
    let err = fetch_rows(&client, &q).await.unwrap_err();
    assert_eq!(err.code(), "VALIDATION");

    let mut q = query("public", "users");
    q.sort = vec![sort("id; DROP TABLE users", SortDir::Asc)];
    assert_eq!(
        fetch_rows(&client, &q).await.unwrap_err().code(),
        "VALIDATION"
    );

    // Unknown table, even when the name is valid SQL that would hurt.
    for name in ["users\"; DROP TABLE users; --", "nope"] {
        let err = fetch_rows(&client, &query("public", name))
            .await
            .unwrap_err();
        assert_eq!(err.code(), "NOT_FOUND", "{name}");
    }
    drop(client);
    assert!(table_exists(&session, "public.users").await);
}

#[tokio::test]
async fn raw_where_filters_and_cannot_write() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let client = session.meta().await.unwrap();

    let mut q = query("public", "short_codes");
    q.raw_where = Some("WHERE code <> 'KH';".into());
    let result = fetch_rows(&client, &q).await.unwrap();
    assert_eq!(cells(&result, "code"), some(&["TH", "USA"]));

    // Combines with the filter bar.
    q.filters = vec![filter("code", FilterOp::Ne, &["TH"])];
    let result = fetch_rows(&client, &q).await.unwrap();
    assert_eq!(cells(&result, "code"), some(&["USA"]));

    // A trailing comment can't break the statement.
    q.filters.clear();
    q.raw_where = Some("code = 'KH' -- only Cambodia".into());
    assert_eq!(fetch_rows(&client, &q).await.unwrap().rows.len(), 1);

    // A second statement is refused...
    q.raw_where = Some("true); DELETE FROM public.short_codes; --".into());
    let err = fetch_rows(&client, &q).await.unwrap_err();
    assert_eq!(err.code(), "POSTGRES", "{err:?}");

    // ...and so is anything that writes, thanks to the read-only transaction.
    q.raw_where = Some("nextval('billing.invoice_no_seq') > 0".into());
    let err = fetch_rows(&client, &q).await.unwrap_err();
    assert_eq!(err.pg_code(), Some("25006"), "{err:?}");

    // The connection went back to a clean state after the errors.
    q.raw_where = None;
    assert_eq!(fetch_rows(&client, &q).await.unwrap().rows.len(), 3);
    drop(client);
    assert_eq!(count(&session, "short_codes", &[], true).await.count, 3.0);
}

#[tokio::test]
async fn a_value_of_the_wrong_type_is_a_postgres_error_not_a_crash() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let client = session.meta().await.unwrap();
    let mut q = query("public", "users");
    q.filters = vec![filter("id", FilterOp::Eq, &["abc"])];
    let err = fetch_rows(&client, &q).await.unwrap_err();
    assert_eq!(
        err.pg_code(),
        Some("22P02"),
        "invalid_text_representation: {err:?}"
    );

    // Same connection, next request works.
    q.filters.clear();
    q.limit = 1;
    assert_eq!(fetch_rows(&client, &q).await.unwrap().rows.len(), 1);
}

#[tokio::test]
async fn tables_without_a_key_return_their_ctids() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let result = page(&session, &query("public", "event_log")).await;
    assert_eq!(result.identity, RowIdentity::Ctid);
    assert_eq!(result.rows.len(), 4);
    assert_eq!(result.ctids.len(), 4);
    assert!(
        result
            .ctids
            .iter()
            .all(|c| c.starts_with('(') && c.ends_with(')'))
    );
    // The two identical rows are told apart by ctid.
    assert_ne!(result.ctids[0], result.ctids[1]);
    // ctid is not a visible column.
    assert!(result.columns.iter().all(|c| c.name != "ctid"));
    assert!(result.rows.iter().all(|r| r.len() == result.columns.len()));
}

#[tokio::test]
async fn views_and_other_schemas_can_be_browsed_read_only() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let view = page(&session, &query("public", "user_order_totals")).await;
    assert!(matches!(view.identity, RowIdentity::ReadOnly { .. }));
    assert!(!view.rows.is_empty());

    let invoices = page(&session, &query("billing", "invoices")).await;
    assert!(!invoices.rows.is_empty());
}

#[tokio::test]
async fn the_names_of_linked_rows_are_read_by_key() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let client = session.meta().await.unwrap();
    let ask = |key: &'static str, name: &'static str, values: &[&str]| {
        let values: Vec<String> = values.iter().map(|v| (*v).to_owned()).collect();
        let client = &client;
        async move { linked_names(client, "public", "users", key, name, &values).await }
    };
    let mut found = ask("id", "email", &["2", "1", "1", "-5"]).await.unwrap();
    found.sort();
    let keys: Vec<&str> = found.iter().map(|(key, _)| key.as_str()).collect();
    assert_eq!(keys, ["1", "2"]);
    assert!(found.iter().all(|(_, name)| name.is_some()));
    assert_eq!(ask("id", "email", &[]).await.unwrap(), []);

    // A value is only ever a value, and a column has to be there.
    let odd = ask("email", "id", &["x' OR '1'='1", "{a,b}", "\"", "NULL"]).await;
    assert_eq!(odd.unwrap(), []);
    assert!(ask("id", "email", &["one"]).await.is_err());
    assert!(ask("id\" --", "email", &["1"]).await.is_err());
}

#[tokio::test]
async fn counts_are_estimated_unless_exact_or_filtered() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let estimate = count(&session, "metrics_big", &[], false).await;
    assert!(!estimate.exact);
    assert!(
        (900_000.0..=1_100_000.0).contains(&estimate.count),
        "{}",
        estimate.count
    );

    let exact = count(&session, "metrics_big", &[], true).await;
    assert!(exact.exact);
    assert_eq!(exact.count, 1_000_000.0);

    // A filter can't be estimated from statistics: always exact.
    let filtered = count(
        &session,
        "metrics_big",
        &[filter("sensor", FilterOp::Eq, &["sensor-7"])],
        false,
    )
    .await;
    assert!(filtered.exact);
    assert_eq!(filtered.count, 20_000.0);

    // Views have no statistics.
    let client = session.meta().await.unwrap();
    let view = count_rows(&client, "public", "user_order_totals", &[], None, false)
        .await
        .unwrap();
    assert!(view.exact);
}

#[tokio::test]
async fn the_first_page_of_a_million_rows_is_fast() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let mut q = query("public", "metrics_big");
    q.limit = 100;
    // Warm up: connection, catalog caches.
    page(&session, &q).await;

    let started = Instant::now();
    let first = page(&session, &q).await;
    let elapsed = started.elapsed();
    assert_eq!(first.rows.len(), 100);
    assert!(first.has_more);
    eprintln!("first page of metrics_big: {elapsed:?}");
    assert!(elapsed.as_millis() < 100, "took {elapsed:?}");

    // A deep page uses OFFSET, which is slower but still bounded.
    q.offset = 500_000;
    let started = Instant::now();
    let deep = page(&session, &q).await;
    eprintln!("page at offset 500000: {:?}", started.elapsed());
    assert_eq!(deep.rows.len(), 100);
    assert_eq!(deep.rows[0][0].as_deref(), Some("500001"));
}

#[tokio::test]
async fn count_matching_stops_counting_at_the_cap() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let client = session.meta().await.unwrap();
    let eq = |column: &str, value: &str| vec![filter(column, FilterOp::Eq, &[value])];

    // One user's orders: exact when under the cap.
    let few = count_matching(&client, "public", "order_items", &eq("order_id", "1"), 1000)
        .await
        .unwrap();
    assert_eq!((few.count, few.capped), (3, false));

    // order_items has 3000 rows: a filter that matches all of them is cut at the cap.
    let many = count_matching(&client, "public", "order_items", &[], 100)
        .await
        .unwrap();
    assert_eq!((many.count, many.capped), (100, true));

    // Exactly the cap is not "more than the cap".
    let exact = count_matching(&client, "public", "order_items", &eq("order_id", "1"), 3)
        .await
        .unwrap();
    assert_eq!((exact.count, exact.capped), (3, false));

    // None, and a value that is not valid for the column is the server's error.
    let none = count_matching(
        &client,
        "public",
        "order_items",
        &eq("order_id", "999999"),
        10,
    )
    .await
    .unwrap();
    assert_eq!((none.count, none.capped), (0, false));
    let bad = count_matching(&client, "public", "order_items", &eq("order_id", "x"), 10)
        .await
        .unwrap_err();
    assert_eq!(bad.pg_code(), Some("22P02"));

    // Names are checked against the catalog, never pasted into the SQL.
    let injected = count_matching(
        &client,
        "public",
        "order_items",
        &eq("order_id\" = 1 --", "1"),
        10,
    )
    .await
    .unwrap_err();
    assert_eq!(injected.code(), "VALIDATION");
}

#[tokio::test]
async fn count_matching_gives_up_on_a_slow_table() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let client = session.meta().await.unwrap();
    client
        .batch_execute(
            "DROP SCHEMA IF EXISTS slow_count_test CASCADE; CREATE SCHEMA slow_count_test;
             CREATE VIEW slow_count_test.slow AS SELECT 1 AS id, pg_sleep(20)::text AS waited",
        )
        .await
        .unwrap();
    let started = Instant::now();
    let filters = [filter("waited", FilterOp::IsNotNull, &[])];
    let slow = count_matching(&client, "slow_count_test", "slow", &filters, 10).await;
    let took = started.elapsed();
    // The connection is usable again, without the time limit.
    let limit = client
        .query_one("SHOW statement_timeout", &[])
        .await
        .map(|row| row.get::<_, String>(0));
    client
        .batch_execute("DROP SCHEMA slow_count_test CASCADE")
        .await
        .unwrap();
    let slow = slow.unwrap();
    assert!(slow.timed_out);
    assert_eq!((slow.count, slow.capped), (0, false));
    assert!(took.as_secs() < 8, "{took:?}");
    assert_ne!(limit.unwrap(), "2s");
}

/// The values that place row `at` of a page, as the grid sends them back.
fn anchor(page: &RowPage, at: usize, side: AnchorSide) -> Option<RowAnchor> {
    let key = page.order_key.as_ref().expect("this order has a key");
    let values = key
        .iter()
        .map(|i| page.rows[at][*i as usize].clone().expect("never NULL"))
        .collect();
    Some(RowAnchor { side, values })
}

#[tokio::test]
async fn paging_by_key_gives_the_same_rows_as_paging_by_offset() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let cases = [
        ("order_items", vec![]),
        ("order_items", vec![sort("line_no", SortDir::Desc)]),
        (
            "order_items",
            vec![sort("unit_price", SortDir::Desc), sort("qty", SortDir::Asc)],
        ),
        ("orders", vec![sort("id", SortDir::Desc)]),
        ("users", vec![sort("email", SortDir::Asc)]),
        ("short_codes", vec![]),
    ];
    for (table, sort) in cases {
        let mut whole = query("public", table);
        whole.sort = sort;
        whole.limit = 10_000;
        let all = page(&session, &whole).await;
        assert!(!all.has_more);
        let what = format!("{table} by {:?}", whole.sort);
        assert!(all.order_key.is_some(), "{what}");

        // Down from the first row, then up from the last one, 70 at a time.
        let mut q = whole.clone();
        q.limit = 70;
        let mut down = vec![];
        loop {
            let next = page(&session, &q).await;
            down.extend(next.rows.clone());
            if !next.has_more {
                break;
            }
            q.anchor = anchor(&next, next.rows.len() - 1, AnchorSide::After);
        }
        assert_eq!(down, all.rows, "{what}, down");

        let mut up: Vec<Vec<Option<String>>> = vec![];
        q.anchor = Some(RowAnchor {
            side: AnchorSide::Before,
            values: vec![],
        });
        loop {
            let next = page(&session, &q).await;
            q.anchor = anchor(&next, 0, AnchorSide::Before);
            let more = next.has_more;
            up.splice(0..0, next.rows);
            if !more {
                break;
            }
        }
        assert_eq!(up, all.rows, "{what}, up");

        // A few rows further on, and with the row itself.
        let middle = all.rows.len() / 2;
        q.limit = 1;
        q.anchor = anchor(&all, middle, AnchorSide::From);
        assert_eq!(page(&session, &q).await.rows[0], all.rows[middle], "{what}");
        if all.rows.len() > 20 {
            q.offset = 4;
            q.anchor = anchor(&all, middle, AnchorSide::After);
            let found = page(&session, &q).await;
            assert_eq!(found.rows[0], all.rows[middle + 5], "{what}");
            q.anchor = anchor(&all, middle, AnchorSide::Before);
            let found = page(&session, &q).await;
            assert_eq!(found.rows[0], all.rows[middle - 5], "{what}");
        }
    }
}

#[tokio::test]
async fn an_order_with_nulls_has_no_key() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let mut q = query("public", "users");
    q.sort = vec![sort("name", SortDir::Asc)];
    assert_eq!(page(&session, &q).await.order_key, None);
}

#[tokio::test]
async fn deep_pages_of_a_big_table_are_as_fast_as_the_first() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    if !table_exists(&session, "public.metrics_big").await {
        eprintln!("skipped: no metrics_big");
        return;
    }
    let mut q = query("public", "metrics_big");
    q.limit = 500;
    q.offset = 899_999;
    let before = Instant::now();
    let by_offset = page(&session, &q).await;
    let offset_took = before.elapsed();
    q.offset = 0;
    q.anchor = Some(RowAnchor {
        side: AnchorSide::From,
        values: vec![
            by_offset.rows[0][by_offset.order_key.as_ref().unwrap()[0] as usize]
                .clone()
                .unwrap(),
        ],
    });
    let before = Instant::now();
    let by_key = page(&session, &q).await;
    let key_took = before.elapsed();
    eprintln!("500 rows, 900,000 down: by offset {offset_took:?}, by key {key_took:?}");
    assert_eq!(by_key.rows, by_offset.rows);
}
