import type { AnyD1Database } from "drizzle-orm/d1";
import { drizzle } from "drizzle-orm/d1";

// Drizzle takes every table as one object.
// oxlint-disable-next-line import/no-namespace
import * as schema from "./schema";

export const getDb = (d1: AnyD1Database) => drizzle(d1, { schema });
