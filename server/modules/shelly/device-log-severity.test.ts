/**
 * Regression: device_logs.severity uses Postgres enum DeviceLogSeverity.
 * Prisma must map LogSeverity → DeviceLogSeverity or every insert fails silently.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const schema = readFileSync(join(__dirname, '../../prisma/schema.prisma'), 'utf8');
const enumBlock = schema.match(/enum LogSeverity\s*\{[\s\S]*?\n\}/);
assert.ok(enumBlock, 'LogSeverity enum missing from schema');
assert.match(
  enumBlock![0],
  /@@map\(\s*"DeviceLogSeverity"\s*\)/,
  'LogSeverity must @@map("DeviceLogSeverity") to match the live Neon enum',
);

const initSql = readFileSync(
  join(__dirname, '../../prisma/migrations/20260608123533_init_massage_chair_mvp_schema/migration.sql'),
  'utf8',
);
assert.match(initSql, /CREATE TYPE "DeviceLogSeverity"/);
assert.match(initSql, /"severity" "DeviceLogSeverity"/);

console.log('device-log-severity.test.ts: ok');
