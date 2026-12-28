import dotenv from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

dotenv.config({ path: resolve(projectRoot, ".env") });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  HOST: z.string().min(1).default("127.0.0.1"),
  DATABASE_PATH: z.string().min(1).default("backend/data/callnote.sqlite"),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://127.0.0.1:5173"),
  WEBHOOK_SECRET: z.string().min(32).optional(),
  MOCK_MODE: z.enum(["true", "false"]).default("true"),
});

export interface AppConfig {
  port: number;
  host: string;
  databasePath: string;
  corsOrigins: string[];
  webhookSecret: string | undefined;
  mockMode: boolean;
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    throw new Error(`Invalid server configuration: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
  }

  return {
    port: parsed.data.PORT,
    host: parsed.data.HOST,
    databasePath: resolve(projectRoot, parsed.data.DATABASE_PATH),
    corsOrigins: parsed.data.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean),
    webhookSecret: parsed.data.WEBHOOK_SECRET,
    mockMode: parsed.data.MOCK_MODE === "true",
  };
}
