import { z } from 'zod'
import type { ArtifactMeta, ImportPreview, PackDefinition, RoleDefinition, ScenarioDefinition } from './types'

export const ENGINE_VERSION = 'wherewolf.rules/v1' as const

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([key, child]) => key !== 'checksum' && child !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function checksum(value: unknown): string {
  const text = stableStringify(value)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

export function withChecksum<T extends { meta: ArtifactMeta }>(artifact: T): T {
  const copy = structuredClone(artifact)
  copy.meta.checksum = checksum(copy)
  return copy
}

const metaSchema = z.object({
  kind: z.enum(['role', 'pack', 'scenario']), namespace: z.string().min(1), uuid: z.string().min(8),
  name: z.string().min(1), version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/),
  schemaVersion: z.number(), engineVersion: z.string(), checksum: z.string().min(1),
  builtIn: z.boolean().optional(), forkedFrom: z.object({ namespace: z.string(), uuid: z.string(), version: z.string() }).optional(),
  unavailableReasons: z.array(z.string()).optional(),
})

const roleLooseSchema = z.object({ id: z.string(), meta: metaSchema.extend({ kind: z.literal('role') }), faction: z.string(), categories: z.array(z.string()), traits: z.array(z.string()), traitDefinitions: z.array(z.object({ id: z.string().min(1), label: z.string().min(1), colour: z.string().regex(/^#[0-9a-fA-F]{6}$/), description: z.string().optional(), builtIn: z.boolean().optional() })).optional(), text: z.object({ summary: z.string(), description: z.string(), moderatorNotes: z.string().optional() }), constants: z.array(z.unknown()), state: z.array(z.unknown()), requirements: z.array(z.string()), abilities: z.array(z.unknown()) }).passthrough()
const packLooseSchema = z.object({ id: z.string(), meta: metaSchema.extend({ kind: z.literal('pack') }), description: z.string(), roleIds: z.array(z.string()), roles: z.array(roleLooseSchema) }).passthrough()
const scenarioLooseSchema = z.object({ id: z.string(), meta: metaSchema.extend({ kind: z.literal('scenario') }), description: z.string(), factions: z.array(z.unknown()), capabilities: z.array(z.string()), defaultPackIds: z.array(z.string()), packs: z.array(packLooseSchema), setupPipeline: z.array(z.unknown()), cyclePipeline: z.array(z.unknown()), victoryRules: z.array(z.unknown()) }).passthrough()

export function parseArtifact(input: string): RoleDefinition | PackDefinition | ScenarioDefinition {
  const raw: unknown = JSON.parse(input)
  const kind = (raw as { meta?: { kind?: string } })?.meta?.kind
  const parsed = kind === 'role' ? roleLooseSchema.parse(raw) : kind === 'pack' ? packLooseSchema.parse(raw) : kind === 'scenario' ? scenarioLooseSchema.parse(raw) : (() => { throw new Error('This file is not a Wherewolf role, pack, or scenario.') })()
  return parsed as unknown as RoleDefinition | PackDefinition | ScenarioDefinition
}

export function previewImport(input: string, installed: Array<RoleDefinition | PackDefinition | ScenarioDefinition>): ImportPreview {
  let artifact: RoleDefinition | PackDefinition | ScenarioDefinition
  try { artifact = parseArtifact(input) } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'Invalid artifact')
  }
  const issues: string[] = []
  if (artifact.meta.engineVersion !== ENGINE_VERSION) issues.push(`Requires ${artifact.meta.engineVersion}; this app supports ${ENGINE_VERSION}.`)
  if (artifact.meta.schemaVersion !== 1) issues.push(`Requires artifact schema ${artifact.meta.schemaVersion}; this app supports schema 1.`)
  if (checksum(artifact) !== artifact.meta.checksum) issues.push('Checksum does not match the file contents.')
  const supportedEffects = new Set(['inspectTrait', 'inspectFaction', 'inspectStatus', 'learnRolesAbsent', 'learnRoleIdentity', 'learnRolePresence', 'learnFactionMembers', 'learnPlayers', 'learnCount', 'learnPresence', 'conditional', 'addStatus', 'removeStatus', 'preventEvent', 'redirectEvent', 'queueAttack', 'kill', 'revive', 'transformRole', 'changeFaction', 'linkRelationship', 'modifyVotesReceived', 'forceBallot', 'grantExtraVotes', 'suppressAction', 'replaceQualifiedCandidate', 'allowCandidateVote', 'announce', 'setState', 'incrementState', 'setStateCount', 'personalWin', 'personalLose', 'endGame', 'cancelNext', 'noop'])
  const supportedPhases = new Set(['role-actions', 'pause', 'aggregate-vote', 'qualification', 'burn-resolution', 'attack-resolution', 'announcements', 'victory-check', 'cycle-end'])
  const embeddedRoles = 'faction' in artifact ? [artifact] : 'roles' in artifact ? artifact.roles : artifact.packs.flatMap((pack) => pack.roles)
  const supportedConditions = new Set(['always', 'all', 'any', 'not', 'actorIsSelf', 'targetIsSelf', 'targetIsRelationship', 'hasTrait', 'hasFaction', 'hasStatus', 'hasRole', 'isAlive', 'ownerInBallot', 'targetRoleHasTrait', 'packSelected', 'publicRolePossible', 'cycle', 'day', 'state', 'fact', 'event', 'count'])
  const supportedPublicRequirements = new Set(['rolePossible', 'traitPossible', 'factionPossible', 'packSelected'])
  const supportedSelectors = new Set(['self', 'chosen', 'eventActor', 'eventTarget', 'allPlayers', 'publicPossibleRoles', 'trait', 'status', 'faction', 'notFaction', 'role', 'relationship', 'highestRoleOrder'])
  const supportedTriggers = new Set(['setup.action', 'day.action', 'night.action', 'vote.beforeTally', 'vote.afterTally', 'ballot.qualified', 'burn.resolving', 'burn.resolved', 'attack.attempted', 'attack.successful', 'attack.hit', 'attack.redirected', 'attack.resolving', 'attack.prevented', 'kill.attempted', 'kill.redirected', 'kill.prevented', 'death.resolved', 'morning.beforeVictory', 'morning.announcements', 'victory.check'])
  const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  function primitive(value: unknown, field: string, supported: Set<string>, kind: string, path: string) {
    const node = object(value), type = String(node[field])
    if (!supported.has(type)) issues.push(`Unsupported ${kind} primitive “${type}” at ${path}.`)
    return node
  }
  function selector(value: unknown, path: string) { primitive(value, 'kind', supportedSelectors, 'selector', path) }
  function condition(value: unknown, path: string) {
    if (value === undefined) return
    const node = primitive(value, 'op', supportedConditions, 'condition', path)
    if (Array.isArray(node.conditions)) node.conditions.forEach((child, index) => condition(child, `${path}.conditions[${index}]`))
    if (node.condition !== undefined) condition(node.condition, `${path}.condition`)
    if (node.selector !== undefined) selector(node.selector, `${path}.selector`)
  }
  function publicRequirements(value: unknown, path: string) {
    if (value === undefined) return
    const node = object(value)
    if (!['all', 'any'].includes(String(node.match))) issues.push(`Unsupported public requirement match “${String(node.match)}” at ${path}.`)
    if (!Array.isArray(node.requirements)) { issues.push(`Unsupported public requirement list at ${path}.requirements.`); return }
    node.requirements.forEach((requirement, index) => primitive(requirement, 'kind', supportedPublicRequirements, 'public requirement', `${path}.requirements[${index}]`))
  }
  function attackModifiers(value: unknown, path: string) {
    if (value === undefined) return
    const node = object(value)
    for (const key of ['guardable', 'healable', 'protectable', 'notifyTargetOnHit']) if (node[key] !== undefined && typeof node[key] !== 'boolean') issues.push(`Attack modifier “${key}” must be boolean at ${path}.${key}.`)
    if (node.witchProtectable !== undefined && typeof node.witchProtectable !== 'boolean') issues.push(`Legacy attack modifier “witchProtectable” must be boolean at ${path}.witchProtectable.`)
  }
  function abilities(value: unknown, path: string) {
    if (!Array.isArray(value)) { issues.push(`Unsupported ability list at ${path}.`); return }
    value.forEach((item, index) => {
      const at = `${path}[${index}]`, node = primitive(item, 'trigger', supportedTriggers, 'trigger', at)
      condition(node.condition, `${at}.condition`)
      publicRequirements(node.publicRequirements, `${at}.publicRequirements`)
      if (node.turnDependency !== undefined) {
        const dependency = object(node.turnDependency)
        if (!['before', 'after'].includes(String(dependency.placement))) issues.push(`Unsupported turn dependency placement at ${at}.turnDependency.`)
        if (typeof dependency.requiresSpokenCall !== 'boolean') issues.push(`Turn dependencies must declare requiresSpokenCall at ${at}.turnDependency.`)
        const anchors = object(dependency.anchors)
        if (!['abilityIds', 'roleTrait'].includes(String(anchors.kind))) issues.push(`Unsupported turn dependency anchor at ${at}.turnDependency.anchors.`)
        if (anchors.kind === 'abilityIds' && !Array.isArray(anchors.abilityIds)) issues.push(`Ability turn dependencies require an abilityIds list at ${at}.turnDependency.anchors.`)
        if (anchors.kind === 'roleTrait' && typeof anchors.trait !== 'string') issues.push(`Role-trait turn dependencies require a trait at ${at}.turnDependency.anchors.`)
      }
      if (node.target !== undefined) selector(object(node.target).selector, `${at}.target.selector`)
      effects(node.effects, `${at}.effects`)
    })
  }
  function visitStatus(value: unknown, path: string) {
    const node = object(value)
    if (node.abilities !== undefined) abilities(node.abilities, `${path}.abilities`)
  }
  function effects(value: unknown, path: string) {
    if (!Array.isArray(value)) { issues.push(`Unsupported effect list at ${path}.`); return }
    value.forEach((item, index) => {
      const at = `${path}[${index}]`, node = primitive(item, 'type', supportedEffects, 'effect', at)
      condition(node.condition, `${at}.condition`)
      for (const key of ['targets', 'guarded', 'replacement']) if (node[key] !== undefined) selector(node[key], `${at}.${key}`)
      for (const key of ['value', 'amount']) if (object(node[key]).count !== undefined) selector(object(node[key]).count, `${at}.${key}.count`)
      if (node.type === 'queueAttack' || node.type === 'kill') attackModifiers(node.modifiers, `${at}.modifiers`)
      if (node.effects !== undefined) effects(node.effects, `${at}.effects`)
      if (node.otherwise !== undefined) effects(node.otherwise, `${at}.otherwise`)
      if (node.type === 'addStatus') visitStatus(node.status, `${at}.status`)
    })
  }
  embeddedRoles.forEach((role) => {
    abilities(role.abilities, `${role.meta.name}.abilities`)
    role.statuses?.forEach((definition, index) => visitStatus(definition, `${role.meta.name}.statuses[${index}]`))
  })
  if ('packs' in artifact) for (const type of new Set([...artifact.setupPipeline, ...artifact.cyclePipeline].map((phase) => String((phase as { type?: unknown }).type)))) if (!supportedPhases.has(type)) issues.push(`Unsupported phase primitive “${type}”.`)
  const sameIdentity = installed.find((item) => item.meta.namespace === artifact.meta.namespace && item.meta.uuid === artifact.meta.uuid && item.meta.version === artifact.meta.version)
  const unsupported = issues.some((issue) => issue.startsWith('Requires') || issue.startsWith('Unsupported') || issue.startsWith('Checksum'))
  const status = unsupported ? 'unsupported' : sameIdentity?.meta.checksum === artifact.meta.checksum ? 'identical' : sameIdentity ? 'fork' : 'new'
  if (status === 'fork') issues.push('The same identity and version already exists with different content. It will be imported as a fork.')
  return { artifact, status, issues }
}

export function forkArtifact<T extends RoleDefinition | PackDefinition | ScenarioDefinition>(artifact: T): T {
  const copy = structuredClone(artifact)
  const oldId = copy.id
  copy.meta.forkedFrom = { namespace: artifact.meta.namespace, uuid: artifact.meta.uuid, version: artifact.meta.version }
  copy.meta.namespace = `local.${crypto.randomUUID().slice(0, 8)}`
  copy.meta.uuid = crypto.randomUUID()
  copy.id = `${copy.meta.namespace}.${copy.meta.kind}.${copy.meta.uuid}`
  copy.meta.name = `${artifact.meta.name} (fork)`
  copy.meta.builtIn = false
  delete copy.meta.unavailableReasons
  if ('faction' in copy) copy.abilities = copy.abilities.map((ability) => ({ ...ability, id: ability.id.startsWith(`${oldId}.`) ? `${copy.id}${ability.id.slice(oldId.length)}` : `${copy.id}.ability.${ability.id.split('.').at(-1)}` }))
  return withChecksum(copy)
}

export function exportFilename(meta: ArtifactMeta): string {
  const safe = meta.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${safe}.ww${meta.kind}.json`
}

export function downloadArtifact(artifact: RoleDefinition | PackDefinition | ScenarioDefinition): void {
  const payload = JSON.stringify(withChecksum(artifact), null, 2)
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url; link.download = exportFilename(artifact.meta); link.click()
  URL.revokeObjectURL(url)
}
