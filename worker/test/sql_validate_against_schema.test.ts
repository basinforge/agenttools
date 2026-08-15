import { describe, it, expect } from "vitest";
import { sql_validate_against_schema, validateSql } from "../src/tools/sql_validate_against_schema";
import { Env } from "../src/lib/types";

const env = {} as Env;

const schema = {
  users: ["id", "name", "age", "email"],
  orders: ["id", "user_id", "total", "status"],
};

describe("sql_validate_against_schema", () => {
  it("validates a clean SELECT with no issues", () => {
    const r = validateSql("SELECT id, name FROM users WHERE age > 18", schema);
    expect(r).toEqual({ valid: true, unknown_tables: [], unknown_columns: [], warnings: [] });
  });

  it("flags an unknown table", () => {
    const r = validateSql("SELECT id FROM customers", schema);
    expect(r.valid).toBe(false);
    expect(r.unknown_tables).toEqual(["customers"]);
  });

  it("flags an unknown column via an alias", () => {
    const r = validateSql("SELECT u.nickname FROM users u", schema);
    expect(r.unknown_columns).toEqual([{ table: "users", column: "nickname" }]);
  });

  it("resolves an unqualified column when exactly one table is in scope", () => {
    const r = validateSql("SELECT bogus_col FROM users", schema);
    expect(r.unknown_columns).toEqual([{ table: "users", column: "bogus_col" }]);
  });

  it("warns instead of falsely flagging an unqualified column with multiple tables in scope", () => {
    const r = validateSql(
      "SELECT total FROM users JOIN orders ON users.id = orders.user_id",
      schema
    );
    expect(r.unknown_columns).toEqual([]);
    expect(r.warnings.some((w) => w.includes("total"))).toBe(true);
  });

  it("checks qualified columns across a JOIN correctly", () => {
    const r = validateSql(
      "SELECT users.name, orders.total FROM users JOIN orders ON users.id = orders.user_id",
      schema
    );
    expect(r.unknown_columns).toEqual([]);
    expect(r.valid).toBe(true);
  });

  it("flags an unknown qualified column across a JOIN", () => {
    const r = validateSql(
      "SELECT orders.nope FROM users JOIN orders ON users.id = orders.user_id",
      schema
    );
    expect(r.unknown_columns).toEqual([{ table: "orders", column: "nope" }]);
  });

  it("checks WHERE clause columns", () => {
    const r = validateSql("SELECT id FROM orders WHERE bogus = 1", schema);
    expect(r.unknown_columns).toEqual([{ table: "orders", column: "bogus" }]);
  });

  it("checks INSERT column list", () => {
    const r = validateSql("INSERT INTO users (id, name, ghost) VALUES (1, 'a', 'b')", schema);
    expect(r.unknown_columns).toEqual([{ table: "users", column: "ghost" }]);
  });

  it("validates a clean INSERT", () => {
    const r = validateSql("INSERT INTO users (id, name) VALUES (1, 'ada')", schema);
    expect(r.valid).toBe(true);
  });

  it("checks UPDATE SET and WHERE columns", () => {
    const r = validateSql("UPDATE users SET nope = 1 WHERE id = 2", schema);
    expect(r.unknown_columns).toEqual([{ table: "users", column: "nope" }]);
  });

  it("validates a clean UPDATE", () => {
    const r = validateSql("UPDATE users SET name = 'x' WHERE id = 1", schema);
    expect(r.valid).toBe(true);
  });

  it("checks DELETE WHERE columns", () => {
    const r = validateSql("DELETE FROM users WHERE bogus = 1", schema);
    expect(r.unknown_columns).toEqual([{ table: "users", column: "bogus" }]);
  });

  it("handles quoted identifiers", () => {
    const r = validateSql('SELECT "id" FROM "users"', schema);
    expect(r.valid).toBe(true);
  });

  it("is case-insensitive for table and column names", () => {
    const r = validateSql("SELECT ID, Name FROM USERS", schema);
    expect(r.valid).toBe(true);
  });

  it("ignores string literal contents when scanning for identifiers", () => {
    const r = validateSql("SELECT id FROM users WHERE name = 'FROM orders bogus'", schema);
    expect(r.valid).toBe(true);
    expect(r.unknown_tables).toEqual([]);
  });

  it("ignores -- line comments", () => {
    const r = validateSql("SELECT id FROM users -- WHERE bogus_col = 1\n", schema);
    expect(r.valid).toBe(true);
  });

  it("rejects an unsupported statement type (e.g. CREATE TABLE)", async () => {
    expect(() => validateSql("CREATE TABLE x (id INT)", schema)).toThrowError(/unsupported/);
  });

  it("rejects multiple statements", async () => {
    await expect(
      sql_validate_against_schema.handler(
        { sql: "SELECT id FROM users; DROP TABLE users;", schema },
        env
      )
    ).rejects.toMatchObject({ status: 422 });
  });

  it("allows a single trailing semicolon", () => {
    const r = validateSql("SELECT id FROM users;", schema);
    expect(r.valid).toBe(true);
  });

  it("rejects a missing sql field", async () => {
    await expect(sql_validate_against_schema.handler({ schema } as any, env)).rejects.toThrow();
  });

  it("rejects a non-object schema", async () => {
    await expect(
      sql_validate_against_schema.handler({ sql: "SELECT 1", schema: "nope" as any }, env)
    ).rejects.toThrow();
  });

  it("example in the registry actually works as documented", async () => {
    const r = await sql_validate_against_schema.handler(
      sql_validate_against_schema.example.input as any,
      env
    );
    expect(r).toEqual(sql_validate_against_schema.example.output);
  });

  it("determinism: same input twice gives identical output", async () => {
    const input = {
      sql: "SELECT u.id, o.total FROM users u JOIN orders o ON u.id = o.user_id WHERE u.age > 21",
      schema,
    };
    const a = await sql_validate_against_schema.handler(input, env);
    const b = await sql_validate_against_schema.handler(input, env);
    expect(a).toEqual(b);
  });
});
