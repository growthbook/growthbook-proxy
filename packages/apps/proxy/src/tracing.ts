/*
 * Copyright The OpenTelemetry Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import * as opentelemetry from "@opentelemetry/sdk-node";
import { diag, DiagConsoleLogger, DiagLogLevel } from "@opentelemetry/api";
import {
  getNodeAutoInstrumentations,
  getResourceDetectors,
} from "@opentelemetry/auto-instrumentations-node";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";

// `@opentelemetry/core` removed `getEnv()` in 2.x; read OTEL_LOG_LEVEL directly.
const envLevel = (process.env.OTEL_LOG_LEVEL ?? "").toUpperCase();
const logLevel =
  envLevel in DiagLogLevel
    ? DiagLogLevel[envLevel as keyof typeof DiagLogLevel]
    : DiagLogLevel.INFO;
diag.setLogger(new DiagConsoleLogger(), logLevel);

// Let NodeSDK configure its built-in Prometheus reader from the environment.
const metricReader =
  process.env.OTEL_METRICS_EXPORTER === "prometheus"
    ? undefined
    : new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter(),
        exportIntervalMillis: 10000,
      });

const sdk = new opentelemetry.NodeSDK({
  instrumentations: getNodeAutoInstrumentations(),
  resourceDetectors: getResourceDetectors(),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metricReader: metricReader as any, // Suppressing otel TypeError due to minor version mismatch
});

try {
  sdk.start();
  diag.info("OpenTelemetry automatic instrumentation started successfully");
} catch (error) {
  diag.error(
    "Error initializing OpenTelemetry SDK. Your application is not instrumented and will not produce telemetry",
    error,
  );
}

const shutdownSdk = () => {
  sdk
    .shutdown()
    .then(() => diag.debug("OpenTelemetry SDK terminated"))
    .catch((error) => diag.error("Error terminating OpenTelemetry SDK", error));
};
// Flush on both stop signals, matching the app's own handlers.
process.on("SIGTERM", shutdownSdk);
process.on("SIGINT", shutdownSdk);
