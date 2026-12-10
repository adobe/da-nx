import { loadIms } from '../../../utils/ims.js';
import { getOrgId, aoContext } from './uploads.js';
import { resolveManifestId } from './manifest.js';
import { resolveChatBases } from './endpoints.js';
import { HARNESS } from '../../../utils/ewFlags.js';

const SKILLS_CACHE_PREFIX = 'da-chat-ao-skills';

// CMA lists include the site's skills, so they are cached per site.
function getSkillsCacheKey(tenantId, { org, site, harness } = {}) {
  if (!tenantId) return null;
  const base = `${SKILLS_CACHE_PREFIX}--${tenantId}`;
  if (harness !== HARNESS.CMA) return base;
  return org && site ? `${base}--cma--${org}/${site}` : `${base}--cma`;
}

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]{1,60}$/i;

export function toSlashMenuItems({ skills = [], filter } = {}) {
  const items = skills
    .filter(({ name }) => !filter || name.toLowerCase().includes(filter))
    .map(({ name, description }) => ({
      id: name,
      label: `/${name}`,
      description,
    }));
  return items.length ? [{ section: 'Skills' }, ...items] : [];
}

const compareByName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

// Also accepts legacy cached plain-name strings.
function normalizeSkills(list) {
  const skills = list
    .map((s) => (typeof s === 'string' ? { name: s } : s))
    .filter((s) => typeof s?.name === 'string')
    .map((s) => ({
      name: s.name.trim(),
      description: typeof s.description === 'string' ? s.description.trim() : '',
    }))
    .filter((s) => SKILL_NAME_RE.test(s.name))
    .sort(compareByName);
  return skills.length ? skills : null;
}

// Prefer display_description; fall back to description when missing or blank.
const pickDescription = ({ display_description: display, description } = {}) => (
  typeof display === 'string' && display.trim() ? display : description
);

function parseSkillsListResponse(json) {
  const skills = Array.isArray(json?.skills) ? json.skills : null;
  if (!skills) return null;
  return normalizeSkills(skills
    .filter((s) => !s?.hidden && s?.user_invocable !== false)
    .map((s) => ({ name: s?.name, description: pickDescription(s ?? {}) })));
}

export async function loadCachedSkills(scope = {}) {
  try {
    const { projectedProductContext } = await loadIms();
    const key = getSkillsCacheKey(getOrgId(projectedProductContext), scope);
    if (!key) return null;
    const raw = localStorage.getItem(key);
    const skills = raw ? JSON.parse(raw) : null;
    return Array.isArray(skills) ? normalizeSkills(skills) : null;
  } catch {
    return null;
  }
}

function saveCachedSkills(skills, tenantId, scope) {
  try {
    const key = getSkillsCacheKey(tenantId, scope);
    if (key) localStorage.setItem(key, JSON.stringify(skills));
  } catch {
    // localStorage can throw (quota, private mode)
  }
}

// Best-effort catalog lookup; returns null on error, leaving the cache intact.
// With the CMA harness, skills route to the bridge (needs explicit x-user-id)
// instead of Agent Orchestrator.
export async function fetchSkills({ org, site, harness } = {}) {
  try {
    const {
      headers, tenantId, userId, projectedProductContext,
    } = await aoContext();
    const isCma = harness === HARNESS.CMA;
    const { httpBase } = resolveChatBases({ harness, projectedProductContext });
    // The bridge lists a site's DA skills only when it knows the site.
    const skillsHeaders = {
      ...headers,
      ...(isCma && userId && { 'x-user-id': userId }),
      ...(isCma && org && site && { 'x-site': `${org}/${site}` }),
    };
    const { manifestId } = await resolveManifestId({ org, site, harness });
    const resp = await fetch(`${httpBase}/api/v1/skills?manifest_id=${manifestId}`, { headers: skillsHeaders });
    if (!resp.ok) return null;
    const skills = parseSkillsListResponse(await resp.json());
    if (skills) saveCachedSkills(skills, tenantId, { org, site, harness });
    return skills;
  } catch {
    return null;
  }
}
