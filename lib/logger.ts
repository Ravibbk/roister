export interface LogFields {
  campaignId?: string;
  jobId?: string;
  stage?: string;
  batchIndex?: number;
  durationMs?: number;
  count?: number;
  promptTokens?: number;
  completionTokens?: number;
  model?: string;
  [key: string]: unknown;
}

function emit(level: "info" | "warn" | "error", event: string, fields: LogFields = {}) {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...fields,
  };
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info: (event: string, fields?: LogFields) => emit("info", event, fields),
  warn: (event: string, fields?: LogFields) => emit("warn", event, fields),
  error: (event: string, fields?: LogFields) => emit("error", event, fields),
};
