export const scopes = {
  reported_output_inspection: "Reported output inspection",
  targeted_rerun: "Targeted rerun",
  full_rerun: "Full rerun",
};
export const verdicts = { matched: "Matched", differed: "Differed", blocked: "Blocked" };
export const assertionStatuses = ["pass", "fail", "inconclusive"];
export const limitationLabels = {
  same_observations: "Same observations as the original analysis",
  scope_only: "Limited to the checks described",
  data_unavailable: "Some inputs could not be obtained",
  environment_unavailable: "The required environment could not be recreated",
  compute_unavailable: "The required compute was unavailable",
  run_error: "The workflow could not complete",
  another_reason: "Other limitation",
};
export const licenses = { "CC-BY-4.0":"CC BY 4.0", "CC0-1.0":"CC0 1.0" };
export function escape(value = "") {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;",
  })[ch]);
}

export function readFields(form, manifest) {
  return {
    scope: form.get("scope") ?? "",
    outcome: form.get("outcome") ?? "",
    observed_assertion: form.get("observed_assertion") || null,
    prior: form.get("prior") ?? "",
    independence: form.get("independence") === "yes",
    limitations: [...new Set(form.getAll("limitation"))],
    license: form.get("license") ?? "",
    observations: manifest.outcomes.map(({key}) => ({
      key, value: (form.get("value_" + key) ?? "").trim(),
      n: (form.get("n_" + key) ?? "").trim(),
    })),
  };
}

function numberOrNull(text) {
  return text === "" || !Number.isFinite(Number(text)) ? null : Number(text);
}

export function validateReview(fields, manifest, fallbackCredit) {
  const issues = [];
  if (!Object.hasOwn(scopes, fields.scope)) issues.push("Choose what you checked.");
  if (!Object.hasOwn(verdicts, fields.outcome)) issues.push("Choose an assessment outcome.");
  if (!fields.independence) issues.push("Confirm you can review this bundle independently.");
  if (!["yes","no"].includes(fields.prior)) issues.push("Say whether you consulted prior assessments.");
  if (!Object.hasOwn(licenses, fields.license)) issues.push("Choose a license for your public assessment.");
  if (fields.limitations.some((key) => !Object.hasOwn(limitationLabels, key))) issues.push("Choose a listed limitation.");
  if (fields.outcome === "blocked" && !fields.limitations.length) issues.push("Select a reason the check was blocked.");
  if (fields.observed_assertion !== null && !assertionStatuses.includes(fields.observed_assertion)) {
    issues.push("Choose a valid assertion outcome.");
  }
  const comparisons = fields.observations.map((item, index) => {
    const reference = manifest.outcomes[index];
    const value = numberOrNull(item.value);
    const n = numberOrNull(item.n);
    if ((item.value && value === null) || (item.n && (!Number.isSafeInteger(n) || n < 0))) {
      issues.push("Use a finite number and a nonnegative whole count for " + reference.label + ".");
    }
    const valueMatches = value === null ? null :
      value.toFixed(manifest.decimal_places) === reference.value.toFixed(manifest.decimal_places);
    const nMatches = n === null ? null : n === reference.n;
    return { key:item.key, value, n, value_matches:valueMatches, n_matches:nMatches };
  });
  const assertionMatches = fields.observed_assertion === null ? null :
    fields.observed_assertion === manifest.reported_assertion;
  if (fields.scope === "full_rerun" && fields.outcome !== "blocked") {
    const missing = comparisons.some((row) => row.value === null || (manifest.compare_counts && row.n === null));
    if (missing || assertionMatches === null) {
      issues.push("For a full rerun, provide all measured outputs, required counts, and the assertion result.");
    } else {
      const match = comparisons.every((row) => row.value_matches && (!manifest.compare_counts || row.n_matches)) &&
        assertionMatches;
      if ((fields.outcome === "matched") !== match) issues.push("The verdict disagrees with the supplied comparisons.");
    }
  }
  return {
    issues,
    report: {
      schema_version:1, review_scope:fields.scope, review_outcome:fields.outcome,
      observed_assertion:fields.observed_assertion, assertion_matches:assertionMatches,
      prior_assessments_consulted:fields.prior === "yes", independence:"self_declared",
      limitations:fields.limitations, public_credit:fallbackCredit, license:fields.license, comparisons,
    },
  };
}
