export * from "./ir.ts";
export * from "./lower.ts";
export * from "./analysis.ts";

export { prepare_module, summarize_functions, apply_summaries } from "./summary.ts";
export type { FunctionSummary, ParamSummary, ModuleSummaries } from "./summary.ts";
export { analyze_module } from "./analysis.ts";
export type { IrModuleAnalysis } from "./analysis.ts";
