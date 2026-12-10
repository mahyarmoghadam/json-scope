import { defineConfig } from "vitest/config";

// One file at a time: timings taken while another perf file runs alongside are not comparable.
export default defineConfig({ test: { include: ["test/perf/**/*.test.ts"], fileParallelism: false } });
