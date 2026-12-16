import {afterAll} from "vitest";
import {pool} from "../src/db.js";
import {logOutput} from "../src/logger.js";

if (!process.env.DB_NAME?.endsWith("_test")) {
  throw new Error(
    `Refusing to run tests: DB_NAME must end with "_test", but it is "${process.env.DB_NAME}"`,
  );
}

// Keep test output readable: no log lines (tests that check logging replace this again).
logOutput.write = () => {};

// Close the database connections when a test file finishes
afterAll(async () => {
  await pool.end();
});
