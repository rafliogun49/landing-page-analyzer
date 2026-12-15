import { visualReadSchema, type RenderedPage, type VisualRead } from "@lpa/shared";
import type { OpenRouterTransport } from "./deps";
import { callModel, type ModelTiming } from "./router";
import { buildVisualReadMessages } from "./visual-read-prompt";

/** The Visual Read step: a vision-model Model Router call. Returns null when every model failed. */
export async function runVisualRead(
  transport: OpenRouterTransport,
  db: D1Database,
  analysisId: string,
  page: RenderedPage,
  signal?: AbortSignal,
  timing?: ModelTiming,
): Promise<VisualRead | null> {
  const res = await callModel({
    transport,
    db,
    analysisId,
    step: "visual_read",
    messages: buildVisualReadMessages(page),
    schema: visualReadSchema,
    signal,
    ...timing,
  });
  return res.ok ? res.value : null;
}

/** The Visual Read as text for the Analysis prompt. */
export function formatVisualRead(v: VisualRead): string {
  return [
    `First screen: ${v.firstScreen}`,
    `Call-to-action prominence: ${v.ctaProminence}`,
    `Visual hierarchy: ${v.visualHierarchy}`,
    `Contrast: ${v.contrast}`,
    `Clutter: ${v.clutter}`,
    `Imagery and the offer: ${v.imageryFit}`,
  ].join("\n");
}
