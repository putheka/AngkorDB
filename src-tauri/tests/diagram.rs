//! The ER diagram's data: tables, columns, keys and foreign keys of a schema (ANG-92).

mod common;

use angkordb_lib::db::diagram::schema_diagram;
use angkordb_lib::models::diagram::{DiagramForeignKey, DiagramTable, SchemaDiagram};
use angkordb_lib::models::schema::ObjectKind;
use common::{Scratch, open_or_skip, run_all};

fn table<'a>(diagram: &'a SchemaDiagram, name: &str) -> &'a DiagramTable {
    diagram
        .tables
        .iter()
        .find(|t| t.name == name)
        .unwrap_or_else(|| panic!("no table {name}"))
}

fn key<'a>(diagram: &'a SchemaDiagram, table: &str, target: &str) -> &'a DiagramForeignKey {
    diagram
        .foreign_keys
        .iter()
        .find(|k| k.table == table && k.target_table == target)
        .unwrap_or_else(|| panic!("no key {table} → {target} in {:?}", diagram.foreign_keys))
}

fn strings(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| (*n).to_owned()).collect()
}

#[tokio::test]
async fn the_seed_schema_has_its_tables_keys_and_links() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let diagram = schema_diagram(&session.meta().await.unwrap(), "public")
        .await
        .unwrap();
    assert!(!diagram.truncated);

    let users = table(&diagram, "users");
    assert_eq!(users.kind, ObjectKind::Table);
    let id = users.columns.iter().find(|c| c.name == "id").unwrap();
    assert!(id.primary_key && !id.nullable);
    assert_eq!(id.type_name, "bigint");

    // Unique alone: a single-column primary key or unique constraint. Not a plain column.
    let is_unique = |t: &str, c: &str| {
        table(&diagram, t)
            .columns
            .iter()
            .find(|x| x.name == c)
            .unwrap()
            .unique
    };
    assert!(is_unique("users", "id"));
    assert!(is_unique("users", "email"));
    assert!(is_unique("users", "uuid"));
    assert!(!is_unique("users", "name"));
    // Both columns of a composite key are marked as key columns, but neither is unique alone.
    assert!(!is_unique("order_items", "order_id"));
    assert!(!is_unique("order_items", "line_no"));

    // A composite primary key: both columns are marked.
    let items = table(&diagram, "order_items");
    let keyed: Vec<_> = items
        .columns
        .iter()
        .filter(|c| c.primary_key)
        .map(|c| c.name.as_str())
        .collect();
    assert_eq!(keyed, ["order_id", "line_no"]);

    let orders_users = key(&diagram, "orders", "users");
    assert_eq!(orders_users.columns, strings(&["user_id"]));
    assert_eq!(orders_users.target_columns, strings(&["id"]));
    assert_eq!(
        (
            orders_users.schema.as_str(),
            orders_users.target_schema.as_str()
        ),
        ("public", "public")
    );
    key(&diagram, "order_items", "orders");

    // A key from another schema into this one is listed, so it can be drawn as a stub.
    let invoices = key(&diagram, "invoices", "orders");
    assert_eq!(invoices.schema, "billing");

    // Views are tables of the diagram too, without keys.
    assert_eq!(table(&diagram, "user_order_totals").kind, ObjectKind::View);
    // Columns keep their table order.
    assert_eq!(users.columns[0].name, "id");
    session.close().await;
}

#[tokio::test]
async fn the_other_schema_sees_its_key_going_out() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let diagram = schema_diagram(&session.meta().await.unwrap(), "billing")
        .await
        .unwrap();
    let invoices = key(&diagram, "invoices", "orders");
    assert_eq!(invoices.target_schema, "public");
    assert!(diagram.tables.iter().all(|t| t.name != "orders"));
    session.close().await;
}

#[tokio::test]
async fn composite_self_referencing_and_partitioned_keys() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "diagram").await;
    let session = scratch.open().await;
    run_all(
        &session,
        "CREATE TABLE staff (id int PRIMARY KEY, manager_id int REFERENCES staff (id));
         CREATE TABLE regions (country text, code text, PRIMARY KEY (country, code));
         CREATE TABLE shops (id int PRIMARY KEY, country text, region text,
                             FOREIGN KEY (country, region) REFERENCES regions (country, code));
         CREATE TABLE sales (id int, sold_on date, shop_id int REFERENCES shops (id),
                             PRIMARY KEY (id, sold_on)) PARTITION BY RANGE (sold_on);
         CREATE TABLE sales_2026 PARTITION OF sales
                FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
         CREATE TABLE empty_one ();",
        &[],
    )
    .await
    .unwrap();

    let diagram = schema_diagram(&session.meta().await.unwrap(), "public")
        .await
        .unwrap();
    let staff = key(&diagram, "staff", "staff");
    assert_eq!(staff.columns, strings(&["manager_id"]));

    let shops = key(&diagram, "shops", "regions");
    assert_eq!(shops.columns, strings(&["country", "region"]));
    assert_eq!(shops.target_columns, strings(&["country", "code"]));

    // The partitioned table is one table with one key; its partition is not drawn.
    assert_eq!(table(&diagram, "sales").kind, ObjectKind::PartitionedTable);
    assert!(diagram.tables.iter().all(|t| t.name != "sales_2026"));
    assert_eq!(
        diagram
            .foreign_keys
            .iter()
            .filter(|k| k.target_table == "shops")
            .count(),
        1
    );
    // A table with no columns is still a table.
    assert!(table(&diagram, "empty_one").columns.is_empty());

    session.close().await;
    scratch.drop_it(&admin).await;
    admin.close().await;
}
