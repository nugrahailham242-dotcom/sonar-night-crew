/**
 * SonarQube Cloud client (read-only).
 *
 * The night crew only ever reads from SonarQube: open issues and the quality
 * gate status of the main branch. Fixes happen in the repo, never by editing
 * SonarQube state, and the gate is never weakened (hackathon rule 05).
 */

export const SONAR_CLOUD = "https://sonarcloud.io";

export function sonarConfig(env = process.env) {
  return {
    host: env.SONAR_HOST_URL || SONAR_CLOUD,
    projectKey: env.SONAR_PROJECT_KEY || "",
    token: env.SONAR_TOKEN || ""
  };
}

function authHeaders(token) {
  if (!token) return {};
  // SonarQube tokens authenticate as the username with an empty password.
  return { Authorization: `Basic ${Buffer.from(`${token}:`).toString("base64")}` };
}

export async function fetchJson(url, { token = "", fetchImpl = fetch } = {}) {
  const res = await fetchImpl(url, { headers: { Accept: "application/json", ...authHeaders(token) } });
  if (!res.ok) throw new Error(`SonarQube request failed: ${res.status} ${url}`);
  return res.json();
}

/** Normalize one raw SonarQube issue into the shape the crew works with. */
export function normalizeIssue(raw) {
  return {
    key: raw.key,
    rule: raw.rule,
    severity: raw.severity || "INFO",
    type: raw.type || "CODE_SMELL",
    component: raw.component || "",
    line: raw.line ?? null,
    message: raw.message || "",
    effort: raw.effort || "",
    status: raw.status || "OPEN"
  };
}

export async function fetchOpenIssues(config, { fetchImpl = fetch, pageSize = 100 } = {}) {
  if (!config.projectKey) throw new Error("SONAR_PROJECT_KEY is not set");
  const params = new URLSearchParams({
    componentKeys: config.projectKey,
    statuses: "OPEN,CONFIRMED,REOPENED",
    ps: String(pageSize)
  });
  const data = await fetchJson(`${config.host}/api/issues/search?${params}`, {
    token: config.token,
    fetchImpl
  });
  return (data.issues || []).map(normalizeIssue);
}

export async function fetchQualityGate(config, { fetchImpl = fetch } = {}) {
  if (!config.projectKey) throw new Error("SONAR_PROJECT_KEY is not set");
  const params = new URLSearchParams({ projectKey: config.projectKey, branch: "main" });
  const data = await fetchJson(`${config.host}/api/qualitygates/project_status?${params}`, {
    token: config.token,
    fetchImpl
  });
  const status = data.projectStatus || {};
  return {
    status: status.status || "NONE",
    conditions: (status.conditions || []).map((c) => ({
      metric: c.metricKey,
      status: c.status,
      actual: c.actualValue,
      threshold: c.errorThreshold
    }))
  };
}
