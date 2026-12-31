import { ZENODO_ORIGINS } from "./identifiers.js";

export const pilotNoticeVersion = "test-review-2026-12-31";
export const orcidFlowSeconds = 600;
export const reviewerSessionSeconds = 3600;
export const draftRetentionDays = 30;

export function openForTestReview(bundle) {
  return bundle?.state === "listed" && bundle.version_doi === null &&
    bundle.record_url?.startsWith(ZENODO_ORIGINS.sandbox + "/records/");
}

export function sandboxArchiveAvailable(env) {
  return env.ZENODO_MODE === "sandbox" && Boolean(env.ZENODO_TOKEN);
}
