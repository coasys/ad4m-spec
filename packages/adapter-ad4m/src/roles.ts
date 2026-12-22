/**
 * roles.ts — "does this DID hold this role now", judged at call time for
 * an OPERATION's `BY(FROM_ROLE …)`. A port of the executor's role
 * semantics (ad4m repo, origin/dev):
 *
 *   flow_instance/roles/mod.rs      — resolve_role_grants: did-dependence,
 *                                     query_keys, one model_query per DID
 *   flow_instance/roles/dating.rs   — GrantDating: which links date a grant
 *   flow_instance/roles/evidence.rs — RoleGrantEvidence.resolve,
 *                                     granter_authorised
 *   flow_instance/roles/window.rs   — RoleGrantWindow.open_at
 *   flow_evaluator.rs               — requires_query_input/requires_where,
 *                                     RoleGrantLinks.from_instance,
 *                                     target_names_did,
 *                                     cardinality_satisfied
 *   utils.rs                        — normalize_legacy_literal
 *
 * The rule is the same at both ends. A grant is a role instance the
 * translated query matches, dated by a verified link on a DID field from
 * an author the translated rule accepts — or, under `author: "$did"`, by
 * the grantee's own verified link. A revocation is a signed tombstone
 * link (`ad4m://flow/role_grant_revoked`) on the instance naming the
 * DID — never a deletion. Holding is `granted_at <= now < revoked_at`
 * per instance and `count` over the open windows. Everything that cannot
 * be placed, read, or discriminated fails closed: an unreadable,
 * undateable, or DID-blind role holds nobody.
 *
 * Differences from the executor, all fail-closed (see GAPS.md):
 *   - the executor gates each VOTE as of its own timestamp; CAN/INVOKE
 *     judge at call time — `open_at(now)`;
 *   - `producedByFlow` needs the receipt-verification machinery — refused
 *     outright rather than checked;
 *   - `linkedTo` (`parent` scope) has no modelQuery path here — refused;
 *   - a link's signature verdict is read from the decorated row's
 *     `proof.valid` (what a `modelQuery` `links` row carries), not
 *     recomputed — the executor recomputes it from the signature because
 *     its carried form has none.
 */

import type { Ad4mPerspectivePort } from './port.js';
import { literalUrl, type ModelQueryJson } from './flowmap.js';

/** monotonic.rs — the signed tombstone that ends a grant, never a delete. */
export const ROLE_GRANT_REVOKED_PREDICATE = 'ad4m://flow/role_grant_revoked';

export type RoleVerdict =
  | { ok: true; held: boolean }
  | { ok: false; detail: string };

interface RoleLink {
  author?: string;
  timestamp?: string;
  data?: { source?: string; predicate?: string; target?: string };
  proof?: { valid?: boolean };
}

interface RoleRecord { subject: string; instance_uri: string }

/**
 * One `ModelQuery` role rule judged for one DID, against the current
 * graph — `resolve_role_grants` + `RoleGrantEvidence.resolve` +
 * `RoleGrant.eligible_at` collapsed to the call-time question.
 */
export async function holdsRole(
  perspective: Ad4mPerspectivePort,
  role: ModelQueryJson,
  did: string,
  record: RoleRecord,
): Promise<RoleVerdict> {
  const err = (detail: string): RoleVerdict => ({ ok: false, detail });
  if (role === null || typeof role !== 'object' || typeof role.className !== 'string') {
    return err('the role clause is not a role query (a ModelQuery with a className)');
  }
  if (role.producedByFlow !== undefined) {
    return err('producedByFlow cannot be verified here');
  }
  if (role.linkedTo !== undefined) {
    return err('linkedTo cannot be verified here');
  }
  // resolve_role_grants — a rule that cannot tell one DID from another is
  // an error, never "everybody passes".
  if (role.didProperty === undefined && !JSON.stringify(role).includes('$did')) {
    return err(`the role query on '${role.className}' references neither didProperty nor $did`);
  }
  let input: Record<string, unknown>;
  try {
    input = requiresQueryInput(role, record, did);
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
  const dating = grantDating(role, input, did);
  const linkKeys: string[] = [...dating.fields];
  if (dating.byGrantee) {
    // class_predicates — every predicate the role class declares, since
    // any link the grantee wrote on the instance can date the grant.
    try {
      const shapes = await perspective.shapes([role.className]);
      const json = shapes[0]?.shape.toJSON();
      linkKeys.push(...(json?.properties ?? [])
        .map(p => p.path).filter(p => /^[a-z][a-z0-9+.-]*:/i.test(p)));
    } catch (e) {
      return err(`role class '${role.className}': ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  linkKeys.push(ROLE_GRANT_REVOKED_PREDICATE);
  let instances: unknown[];
  try {
    const res = await perspective.modelQuery(
      role.className, JSON.stringify({ ...input, links: linkKeys }));
    instances = res.instances ?? [];
  } catch (e) {
    return err(`role query on '${role.className}': ${e instanceof Error ? e.message : String(e)}`);
  }
  const now = new Date().toISOString();
  const didLiteral = literalUrl(did);
  const ownKeys = linkKeys.slice(dating.fields.length, -1);
  let open = 0;
  try {
    for (const inst of instances) {
      const iid = (inst as { id?: unknown })?.id;
      if (typeof iid !== 'string') continue;
      // RoleGrantLinks.from_instance + GrantDating.granted_at: the
      // earliest verified link that dates the grant, or no window.
      let grantedAt: string | undefined;
      if (dating.fields.length > 0) {
        grantedAt = earliest(
          dating.fields.flatMap(f => linkRows(inst, f))
            .filter(l => isGrantLink(l, iid, did, didLiteral, input)),
        );
      } else if (dating.byGrantee) {
        grantedAt = earliest(
          ownKeys.flatMap(k => linkRows(inst, k))
            .filter(l => isGranteesOwnLink(l, iid, did)),
        );
      }
      if (grantedAt === undefined) continue;
      // revocations_on: signed tombstones naming this DID whose author
      // the rule accepts, earliest first.
      const revocations = linkRows(inst, ROLE_GRANT_REVOKED_PREDICATE)
        .filter(l => l.proof?.valid === true)
        .filter(l => targetNamesDid(l.data?.target, did, didLiteral))
        .filter(l => typeof l.author === 'string' && granterAuthorised(input, l.author))
        .map(l => l.timestamp)
        .filter((t): t is string => typeof t === 'string')
        .sort((a, b) => Date.parse(a) - Date.parse(b) || a.localeCompare(b));
      if (openAt(grantedAt, revocations, now)) open++;
    }
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
  return { ok: true, held: cardinalitySatisfied(role.count, open) };
}

// ---- requires_query_input (flow_evaluator.rs L321-531) ----

function requiresQueryInput(
  role: ModelQueryJson, record: RoleRecord, did: string,
): Record<string, unknown> {
  const where = requiresWhere(role, record, did, undefined, undefined, false);
  const out: Record<string, unknown> = {};
  if (Object.keys(where).length > 0) out.where = where;
  if (hasUnresolvedToken(out)) {
    throw new Error('the translated role query still contains an unresolved token');
  }
  return out;
}

function requiresWhere(
  q: ModelQueryJson, record: RoleRecord, did: string,
  inheritedDidProperty: string | undefined,
  inheritedAuthor: unknown,
  nested: boolean,
): Record<string, unknown> {
  if (nested && q.linkedTo !== undefined) {
    throw new Error('`linkedTo` on an `or` branch is not supported');
  }
  const didProperty = typeof q.didProperty === 'string' ? q.didProperty : inheritedDidProperty;
  const out: Record<string, unknown> = {};
  let author: unknown = undefined;
  const w = q.where !== null && typeof q.where === 'object' && !Array.isArray(q.where)
    ? q.where as Record<string, unknown> : {};
  for (const [field, cond] of Object.entries(w)) {
    const value = whereCondition(field, cond, record, did);
    // a DID property named `author` is a property; the where.author beside
    // it is a field, not the level's granter rule
    if (field === 'author' && didProperty !== 'author') author = value;
    else out[field] = value;
  }
  const alts = Array.isArray(q.or) && q.or.length > 0 ? q.or as ModelQueryJson[] : undefined;
  if (alts !== undefined) {
    for (const alt of alts) {
      if (alt.className !== q.className) {
        throw new Error(`\`or\` branch class '${alt.className}' must match the outer class '${q.className}'`);
      }
      if (alt.count !== undefined) throw new Error('`count` on an `or` branch is not supported');
    }
  }
  // `or` branches that only name a granter fold into one author list,
  // unless that list would replace an author this level inherits.
  const granters = (didProperty !== undefined && author === undefined && alts !== undefined
      && q.didProperty !== undefined && inheritedAuthor === undefined)
    ? granterOnlyBranches(alts, record, did)
    : undefined;
  const collapsed = granters !== undefined;
  if (collapsed) author = granters;
  if (author === undefined && inheritedAuthor === undefined && Object.keys(out).length > 0
      && alts !== undefined && alts.some(namesAuthor)) {
    throw new Error('an `or` arm names an `author` but its level has none');
  }
  const didHere = typeof q.didProperty === 'string' ? q.didProperty
    : (author !== undefined ? didProperty : undefined);
  if (didHere !== undefined) {
    if (didHere in out) {
      throw new Error(`didProperty \`${didHere}\` collides with an existing where field`);
    }
    out[didHere] = did;
  }
  const scope = author !== undefined ? author : inheritedAuthor;
  if (scope !== undefined) {
    for (const field of Object.keys(out)) out[field] = withAuthor(field, out[field], scope);
  }
  if (Object.keys(out).length === 0 && author !== undefined) out.author = author;
  if (alts !== undefined && !collapsed) {
    out.OR = alts.map(alt => requiresWhere(alt, record, did, didProperty, scope, true));
  }
  return out;
}

/** `where_condition`: a `PropertyCondition` — shorthand scalar,
 *  `{equals: v}`, `{in: [...]}` — substituted; `exists`/`matches` bail. */
function whereCondition(field: string, cond: unknown, record: RoleRecord, did: string): unknown {
  if (typeof cond === 'string' || typeof cond === 'number' || typeof cond === 'boolean') {
    return substituteJson(cond, record, did);
  }
  if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
    const o = cond as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 1 && 'equals' in o) return substituteJson(o.equals, record, did);
    if (keys.length === 1 && 'in' in o && Array.isArray(o.in)) {
      return o.in.map(v => substituteJson(v, record, did));
    }
    if ('exists' in o || 'matches' in o) {
      throw new Error(`\`${field}\`: exists/matches are not supported by model_query`);
    }
  }
  throw new Error(`\`${field}\`: not a PropertyCondition the role reader can translate`);
}

/** `granter_only_branches`: the union of every `or` arm's author when
 *  each is only `{ where: { author } }`, else undefined. */
function granterOnlyBranches(
  alts: ModelQueryJson[], record: RoleRecord, did: string,
): unknown {
  const dids: unknown[] = [];
  for (const alt of alts) {
    const w = alt.where !== null && typeof alt.where === 'object' && !Array.isArray(alt.where)
      ? alt.where as Record<string, unknown> : {};
    const onlyAuthor = alt.didProperty === undefined
      && alt.linkedTo === undefined
      && (!Array.isArray(alt.or) || alt.or.length === 0)
      && Object.keys(w).length === 1 && 'author' in w;
    if (!onlyAuthor) return undefined;
    const cond = whereCondition('author', w.author, record, did);
    const found = typeof cond === 'string' ? [cond]
      : Array.isArray(cond) && cond.every(x => typeof x === 'string') ? cond
      : undefined;
    if (found === undefined) return undefined;
    for (const d of found) if (!dids.includes(d)) dids.push(d);
  }
  return dids.length === 1 ? dids[0] : dids;
}

/** `with_author`: `v` → `{eq: v, author}`; a value-ops object takes
 *  `author` as one more key — anything else refuses. */
function withAuthor(field: string, cond: unknown, author: unknown): unknown {
  const VALUE_OPS = new Set(['eq', 'not', 'contains', 'between', 'lt', 'lte', 'gt', 'gte']);
  if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
    const ops = cond as Record<string, unknown>;
    if ('author' in ops) throw new Error(`\`${field}\` already carries an \`author\``);
    const bad = Object.keys(ops).find(k => !VALUE_OPS.has(k));
    if (bad !== undefined) {
      throw new Error(`\`${field}\`: the rule's \`author\` cannot be nested beside \`${bad}\``);
    }
    return { ...ops, author };
  }
  return { eq: cond, author };
}

/** `names_author`: a `where.author` here or on any `or` arm below. */
function namesAuthor(q: ModelQueryJson): boolean {
  const w = q.where !== null && typeof q.where === 'object' && !Array.isArray(q.where)
    ? q.where : {};
  return 'author' in w || (Array.isArray(q.or) && q.or.some(a => namesAuthor(a as ModelQueryJson)));
}

/** FlowTokens::substitute — `$flow.base`, `$flow.uri`/`$flow.instance`,
 *  `$did`; every occurrence, strings only. */
function substituteJson(v: unknown, record: RoleRecord, did: string): unknown {
  if (typeof v === 'string') {
    return v
      .replaceAll('$flow.base', record.subject)
      .replaceAll('$flow.uri', record.instance_uri)
      .replaceAll('$flow.instance', record.instance_uri)
      .replaceAll('$did', did);
  }
  if (Array.isArray(v)) return v.map(x => substituteJson(x, record, did));
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, substituteJson(x, record, did)]));
  }
  return v;
}

/** FlowTokens::contains_token — post-substitution assertion. */
function hasUnresolvedToken(v: unknown): boolean {
  if (typeof v === 'string') {
    return v.includes('$flow.base') || v.includes('$flow.uri')
      || v.includes('$flow.instance') || v.includes('$did');
  }
  if (Array.isArray(v)) return v.some(hasUnresolvedToken);
  if (v !== null && typeof v === 'object') {
    return Object.values(v as Record<string, unknown>).some(hasUnresolvedToken);
  }
  return false;
}

// ---- GrantDating (roles/dating.rs) ----

interface GrantDating { fields: string[]; byGrantee: boolean }

/** `GrantDating::new` — the rule's DID fields off the translated query;
 *  `by_grantee` when `author: "$did"` and no DID field. */
function grantDating(
  role: ModelQueryJson, translated: Record<string, unknown>, did: string,
): GrantDating {
  const fields: string[] = [];
  const w = translated.where;
  if (w !== null && typeof w === 'object' && !Array.isArray(w)) {
    didFields(w as Record<string, unknown>, did, fields);
  }
  const sorted = [...new Set(fields)].sort();
  const byGrantee = sorted.length === 0 && authoredByGrantee(role, undefined);
  return { fields: sorted, byGrantee };
}

/** `did_fields` — where-keys whose condition is the DID itself: the bare
 *  value, or `{eq: did}` with at most a nested `author`. `OR` recurses. */
function didFields(w: Record<string, unknown>, did: string, out: string[]): void {
  for (const [key, cond] of Object.entries(w)) {
    if (key === 'author') continue;
    if (key === 'OR') {
      for (const arm of Array.isArray(cond) ? cond : []) {
        if (arm !== null && typeof arm === 'object' && !Array.isArray(arm)) {
          didFields(arm as Record<string, unknown>, did, out);
        }
      }
      continue;
    }
    const isDid = typeof cond === 'string' ? cond === did
      : cond !== null && typeof cond === 'object' && !Array.isArray(cond)
        ? (cond as Record<string, unknown>).eq === did
          && Object.keys(cond).every(k => k === 'eq' || k === 'author')
        : false;
    if (isDid) out.push(key);
  }
}

/** `authored_by_grantee` — the rule's `author` is `$did` itself (the bare
 *  value or `{equals: "$did"}`), here or on any `or` arm;
 *  `didProperty: "author"` says the same thing. */
function authoredByGrantee(q: ModelQueryJson, inheritedDidProperty: string | undefined): boolean {
  const didProperty = typeof q.didProperty === 'string' ? q.didProperty : inheritedDidProperty;
  const w = q.where !== null && typeof q.where === 'object' && !Array.isArray(q.where)
    ? q.where as Record<string, unknown> : {};
  const a = w.author;
  const condIsDid = a === '$did'
    || (a !== null && typeof a === 'object' && !Array.isArray(a)
      && Object.keys(a as object).length === 1
      && (a as { equals?: unknown }).equals === '$did');
  const own = q.didProperty === 'author' || (didProperty !== 'author' && condIsDid);
  return own || (Array.isArray(q.or)
    && q.or.some(alt => authoredByGrantee(alt as ModelQueryJson, didProperty)));
}

// ---- RoleGrantLinks.from_instance + granter_authorised (evidence.rs) ----

/** `links_rows` — a requested `links` key missing or not a row array is
 *  an error: read as "no links" would fail open for tombstones. */
function linkRows(instance: unknown, key: string): RoleLink[] {
  const iid = (instance as { id?: unknown })?.id ?? '<no id>';
  const rows = (instance as { __links?: Record<string, unknown> })?.__links?.[key];
  if (!Array.isArray(rows)) {
    throw new Error(`no __links.${key} rows on ${iid} — the grant history cannot be read`);
  }
  return rows as RoleLink[];
}

/** `GrantDating::is_grant_link` — on the instance, naming the DID, from
 *  an accepted granter, signed, placeable in time. */
function isGrantLink(
  l: RoleLink, iid: string, did: string, didLiteral: string,
  translated: Record<string, unknown>,
): boolean {
  return l.data?.source === iid
    && targetNamesDid(l.data?.target, did, didLiteral)
    && typeof l.timestamp === 'string' && Number.isFinite(Date.parse(l.timestamp))
    && typeof l.author === 'string' && granterAuthorised(translated, l.author)
    && l.proof?.valid === true;
}

/** `GrantDating::is_grantees_own_link` — on the instance, written by the
 *  candidate, signed, placeable in time. */
function isGranteesOwnLink(l: RoleLink, iid: string, did: string): boolean {
  return l.data?.source === iid
    && l.author === did
    && typeof l.timestamp === 'string' && Number.isFinite(Date.parse(l.timestamp))
    && l.proof?.valid === true;
}

/** `granter_authorised` — every author condition at this level accepts,
 *  and at least one `OR` arm does; no conditions accepts everyone. */
function granterAuthorised(translated: Record<string, unknown>, author: string): boolean {
  const accepted = (w: Record<string, unknown>): boolean => {
    const conds: unknown[] = [];
    for (const [k, v] of Object.entries(w)) {
      if (k === 'OR' || k === 'AND' || k === 'NOT') continue;
      if (k === 'author') conds.push(v);
      else if (v !== null && typeof v === 'object' && !Array.isArray(v)
               && 'author' in v) {
        conds.push((v as Record<string, unknown>).author);
      }
    }
    const own = conds.every(c => authorMatches(author, c));
    const or = w.OR;
    const branches = or === undefined ? true
      : Array.isArray(or)
        ? or.some(a => a !== null && typeof a === 'object' && !Array.isArray(a)
            && accepted(a as Record<string, unknown>))
        : false;
    return own && branches;
  };
  const w = translated.where;
  if (w === undefined) return true;
  if (w === null || typeof w !== 'object' || Array.isArray(w)) return false;
  return accepted(w as Record<string, unknown>);
}

/** `matches_condition` on a WhereCondition, for a string author: eq/in/
 *  not/contains; anything else cannot accept — fail closed. */
function authorMatches(author: string, cond: unknown): boolean {
  if (typeof cond === 'string') return author === cond;
  if (Array.isArray(cond)) return cond.some(c => c === author);
  if (cond !== null && typeof cond === 'object') {
    const c = cond as Record<string, unknown>;
    let matched = false;
    for (const [k, v] of Object.entries(c)) {
      switch (k) {
        case 'eq': if (v !== author) return false; break;
        case 'in': if (!Array.isArray(v) || !v.includes(author)) return false; break;
        case 'not': {
          const ns = Array.isArray(v) ? v : [v];
          if (ns.includes(author)) return false;
          break;
        }
        case 'contains': if (typeof v !== 'string' || !author.includes(v)) return false; break;
        default: return false;
      }
      matched = true;
    }
    return matched;
  }
  return false;
}

// ---- windows (roles/window.rs) + shared predicates (flow_evaluator.rs) ----

/** `earliest` — the earliest link by parsed instant; its timestamp string. */
function earliest(links: RoleLink[]): string | undefined {
  let best: { at: number; ts: string } | undefined;
  for (const l of links) {
    const at = typeof l.timestamp === 'string' ? Date.parse(l.timestamp) : NaN;
    if (!Number.isFinite(at)) continue;
    if (best === undefined || at < best.at) best = { at, ts: l.timestamp! };
  }
  return best?.ts;
}

/** `RoleGrantWindow::open_at` — `granted <= at < revoked` as parsed
 *  instants; anything unplaceable fails closed. */
function openAt(grantedAt: string, revocations: string[], at: string): boolean {
  const a = Date.parse(at);
  const g = Date.parse(grantedAt);
  if (!Number.isFinite(a) || !Number.isFinite(g) || g > a) return false;
  let revoked: number | undefined;
  for (const r of revocations) {
    const p = Date.parse(r);
    if (!Number.isFinite(p)) return false;
    revoked = revoked === undefined ? p : Math.min(revoked, p);
  }
  return revoked === undefined || a < revoked;
}

/** `cardinality_satisfied` — `count.{min,max}` inclusive; unset = ≥1. */
function cardinalitySatisfied(count: unknown, actual: number): boolean {
  if (count === undefined || count === null) return actual >= 1;
  const c = count as { min?: number; max?: number };
  return (c.min === undefined || actual >= c.min)
    && (c.max === undefined || actual <= c.max);
}

/** `target_names_did` — raw DID, `literal:string:`, and the legacy
 *  `literal://string:` spelling. */
function targetNamesDid(target: unknown, did: string, didLiteral: string): boolean {
  return typeof target === 'string'
    && (target === did || normalizeLegacyLiteral(target) === didLiteral);
}

/** `normalize_legacy_literal` — `literal://<kind>:v` → `literal:<kind>:v`. */
function normalizeLegacyLiteral(value: string): string {
  const rest = value.startsWith('literal://') ? value.slice('literal://'.length) : undefined;
  return rest !== undefined && rest.includes(':') ? `literal:${rest}` : value;
}
