#!/usr/bin/env node
// Entry point. node:sqlite still prints an experimental warning on Node 22 and 24;
// hide that one line so the CLI output stays readable. Every other warning passes through.
const emit = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning.message;
  if (text.includes("SQLite is an experimental feature")) return;
  return (emit as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const { run } = await import("./cli.js");
run();
