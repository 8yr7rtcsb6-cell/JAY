import RAPIER, { type Collider, type ImpulseJoint, type PrismaticImpulseJoint, type RevoluteImpulseJoint, type RigidBody, type World } from '@dimforge/rapier3d-compat'
import { Euler, Quaternion, Vector3 } from 'three'
import type { Vec3 } from '@shared/scene'
import { placeAt } from './path'
import { FRAME_RATE, NEWTON, VALUES, type Chunk, type Comparison, type Impact, type Plan, type PlanLink, type PlanPart, type Summary, type Turn } from './types'

/**
 * The calculation itself, without a window or a worker, so tests can compare it with the textbook.
 * Rigid bodies only: nothing in here bends, breaks or wears.
 */

const CHUNK = 15
const MOST_IMPACTS = 1000
/** Slower ones are just things lying on each other. */
const SLOWEST_IMPACT = 20
const SAME_IMPACT = 0.08
/** A kilometre per second. Something in the set-up has come apart. */
const TOO_FAST = 1e6
/** Grams per cubic millimetre. */
const AIR = 1.2e-6
const DEGREES = Math.PI / 180

const vector = ([x, y, z]: Vec3): { x: number; y: number; z: number } => ({ x, y, z })
const quaternion = ([x, y, z, w]: Turn): { x: number; y: number; z: number; w: number } => ({ x, y, z, w })

let ready: Promise<void> | null = null
const start = (): Promise<void> => (ready ??= RAPIER.init())

function descOf({ shape, position, turn, mass }: PlanPart): RAPIER.ColliderDesc | null {
  const make = (): RAPIER.ColliderDesc | null => {
    switch (shape.type) {
      case 'box':
        return RAPIER.ColliderDesc.cuboid(...shape.half)
      case 'ball':
        return RAPIER.ColliderDesc.ball(shape.radius)
      case 'cylinder':
        return RAPIER.ColliderDesc.cylinder(shape.half, shape.radius)
      case 'cone':
        return RAPIER.ColliderDesc.cone(shape.half, shape.radius)
      case 'capsule':
        return RAPIER.ColliderDesc.capsule(shape.half, shape.radius)
      case 'hull':
        return RAPIER.ColliderDesc.convexHull(shape.points)
      case 'mesh':
        return RAPIER.ColliderDesc.trimesh(shape.points, shape.corners)
    }
  }
  return make()?.setTranslation(...position).setRotation(quaternion(turn)).setMass(mass) ?? null
}

/** Axes with X along the link, as a body sees them now. */
function frameOn(body: RigidBody, axis: Vec3): Quaternion {
  const turn = body.rotation()
  const along = new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), new Vector3(...axis).normalize())
  return new Quaternion(turn.x, turn.y, turn.z, turn.w).invert().multiply(along)
}

function jointFor(link: PlanLink, a: RigidBody, b: RigidBody): RAPIER.JointData {
  const local = (body: RigidBody, point: Vec3): Vector3 => {
    const { x, y, z } = body.translation()
    const turn = body.rotation()
    return new Vector3(...point).sub(new Vector3(x, y, z)).applyQuaternion(new Quaternion(turn.x, turn.y, turn.z, turn.w).invert())
  }
  const [onA, onB] = [local(a, link.at), local(b, link.at)]
  switch (link.kind) {
    case 'ball':
      return RAPIER.JointData.spherical(onA, onB)
    case 'fixed':
      return RAPIER.JointData.fixed(onA, frameOn(a, link.axis), onB, frameOn(b, link.axis))
    case 'spring': {
      const { length, stiffness, damping } = link.spring
      return RAPIER.JointData.spring(length, stiffness, damping, local(a, link.from), onB)
    }
    case 'hinge':
      return RAPIER.JointData.revolute(onA, onB, { x: 1, y: 0, z: 0 })
    case 'slider':
      return RAPIER.JointData.prismatic(onA, onB, { x: 1, y: 0, z: 0 })
  }
}

interface Running {
  world: World
  bodies: RigidBody[]
  /** Grams, and the inertia around each main axis. */
  weights: { mass: number; inertia: Vector3; axes: Quaternion }[]
}

/** Everything the solver may hold back with, so a motor at its limit slows down instead of jumping. */
const softness = (speed: number): number => Math.max(0.05, Math.abs(speed) * 0.02)

/**
 * Calculates a run and hands it over in pieces. The same plan always gives the same run on the
 * same computer, which is what makes a timeline to scrub through possible.
 */
export async function* simulate(plan: Plan): AsyncGenerator<Chunk, Summary> {
  await start()
  const step = 1 / plan.rate
  const world = new RAPIER.World({ x: 0, y: -plan.gravity, z: 0 })
  world.timestep = step
  world.lengthUnit = plan.unit
  world.numSolverIterations = plan.links.length > 0 ? 12 : 6
  world.maxCcdSubsteps = 4
  const queue = new RAPIER.EventQueue(true)
  try {
    return yield* go(plan, world, queue, step)
  } finally {
    queue.free()
    world.free()
  }
}

function build(plan: Plan, world: World): Running & { owner: Map<number, number>; anchor: RigidBody } {
  const owner = new Map<number, number>()
  const linked = new Set([...plan.links, ...plan.gears].flatMap(({ a, b }) => [a, b]))
  const add = (body: RigidBody, part: RAPIER.ColliderDesc, index: number, friction: number, bounce: number): void => {
    const collider = world.createCollider(
      part
        .setFriction(friction)
        .setRestitution(bounce)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
        // Asking for every pair takes longer than the physics, so only linked things are asked about.
        .setActiveHooks(linked.has(index) ? RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS : RAPIER.ActiveHooks.NONE),
      body
    )
    owner.set(collider.handle, index)
  }
  const anchor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  if (plan.ground) add(anchor, RAPIER.ColliderDesc.cuboid(1e5, 1e3, 1e5).setTranslation(0, -1e3, 0), -1, plan.ground.friction, 0)
  const bodies = plan.bodies.map((body, index) => {
    const desc =
      body.motion === 'free' ? RAPIER.RigidBodyDesc.dynamic() : body.motion === 'path' ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.fixed()
    desc.setTranslation(...body.position).setRotation(quaternion(body.turn)).setCanSleep(false).setCcdEnabled(true)
    if (body.motion === 'free') desc.setLinvel(...body.velocity).setAngvel(vector(body.spin))
    const made = world.createRigidBody(desc)
    for (const part of body.parts) {
      const collider = descOf(part)
      if (collider) add(made, collider, index, body.friction, body.bounce)
    }
    made.recomputeMassPropertiesFromColliders()
    return made
  })
  const weights = bodies.map((body) => {
    const { x, y, z } = body.principalInertia()
    const turn = body.principalInertiaLocalFrame()
    return { mass: body.mass(), inertia: new Vector3(x, y, z), axes: new Quaternion(turn.x, turn.y, turn.z, turn.w) }
  })
  return { world, bodies, weights, owner, anchor }
}

async function* go(plan: Plan, world: World, queue: RAPIER.EventQueue, step: number): AsyncGenerator<Chunk, Summary> {
  const { bodies, weights, owner, anchor } = build(plan, world)
  const bodyAt = (index: number): RigidBody => bodies[index] ?? anchor
  const pair = (a: number, b: number): string => (a < b ? `${a} ${b}` : `${b} ${a}`)
  /** Parts that are linked share the space around their joint, and gears share that of their teeth. */
  const together = new Set([...plan.links.filter(({ kind }) => kind !== 'spring'), ...plan.gears].map(({ a, b }) => pair(a, b)))
  const hooks: RAPIER.PhysicsHooks = {
    filterContactPair: (first, second) =>
      together.has(pair(owner.get(first) ?? -1, owner.get(second) ?? -1)) ? null : RAPIER.SolverFlags.COMPUTE_IMPULSE,
    filterIntersectionPair: () => false
  }

  const joints = new Map<string, { joint: ImpulseJoint; link: PlanLink; speed: number }>()
  const setMotor = (entry: { joint: ImpulseJoint; link: PlanLink; speed: number }): void => {
    const { motor, kind } = entry.link
    if (!motor || (kind !== 'hinge' && kind !== 'slider')) return
    const joint = entry.joint as RevoluteImpulseJoint | PrismaticImpulseJoint
    joint.configureMotorModel(RAPIER.MotorModel.ForceBased)
    joint.setMotorMaxForce(motor.force)
    joint.configureMotorVelocity(entry.speed, motor.force / softness(entry.speed))
  }
  for (const link of plan.links) {
    const [a, b] = [bodyAt(link.a), bodyAt(link.b)]
    const joint = world.createImpulseJoint(jointFor(link, a, b), a, b, true)
    if (link.kind === 'hinge' || link.kind === 'slider') {
      // Both ends get the same axes at the start, so angles and distances count from there.
      joint.setFrameX1(frameOn(a, link.axis))
      joint.setFrameX2(frameOn(b, link.axis))
      if (link.limits) (joint as RevoluteImpulseJoint).setLimits(...link.limits)
    }
    const entry = { joint, link, speed: link.motor?.speed ?? 0 }
    setMotor(entry)
    joints.set(link.id, entry)
  }

  const gears = plan.gears.map((gear) => ({
    gear,
    a: bodyAt(gear.a),
    b: bodyAt(gear.b),
    /** How far `b` is from where the teeth would have it, in radians. */
    off: 0
  }))
  const events = [...plan.events]
  const pushes = events.flatMap((event) => (event.do === 'push' ? [{ event, body: bodies[plan.bodies.findIndex(({ id }) => id === event.what)] }] : []))
  const free = plan.bodies.flatMap(({ motion, drag }, index) => (motion === 'free' ? [{ index, drag }] : []))
  const paths = plan.bodies.flatMap(({ motion, path, position, turn }, index) => (motion === 'path' ? [{ index, path, position, turn }] : []))

  const velocityAt = (index: number, point: Vector3, before: Float64Array): Vector3 => {
    const body = bodies[index]
    if (!body) return new Vector3()
    const at = index * 6
    const { x, y, z } = body.worldCom()
    const arm = point.clone().sub(new Vector3(x, y, z))
    return new Vector3(before[at + 3], before[at + 4], before[at + 5]).cross(arm).add(new Vector3(before[at], before[at + 1], before[at + 2]))
  }

  const total = Math.round(plan.seconds * plan.rate)
  const every = plan.rate / FRAME_RATE
  const frames = Math.floor(total / every) + 1
  const before = new Float64Array(bodies.length * 6)
  const overlaps = new Map<string, [number, number]>()
  const lastImpact = new Map<string, number>()
  let impactCount = 0
  let problem: string | null = null
  let impacts: Impact[] = []
  let chunk = new Float32Array(CHUNK * bodies.length * VALUES)
  let inChunk = 0
  let frame = 0

  const record = (): void => {
    bodies.forEach((body, index) => {
      const at = (inChunk * bodies.length + index) * VALUES
      const position = body.translation()
      const turn = body.rotation()
      const velocity = body.linvel()
      const spin = body.angvel()
      chunk.set([position.x, position.y, position.z, turn.x, turn.y, turn.z, turn.w, velocity.x, velocity.y, velocity.z, spin.x, spin.y, spin.z], at)
      const weight = weights[index]
      if (!weight || plan.bodies[index]?.motion !== 'free') return
      const around = new Vector3(spin.x, spin.y, spin.z).applyQuaternion(new Quaternion(turn.x, turn.y, turn.z, turn.w).multiply(weight.axes).invert())
      const { inertia, mass } = weight
      const moving = mass * (velocity.x ** 2 + velocity.y ** 2 + velocity.z ** 2) + inertia.x * around.x ** 2 + inertia.y * around.y ** 2 + inertia.z * around.z ** 2
      chunk[at + 13] = moving / 2
      chunk[at + 14] = mass * plan.gravity * body.worldCom().y
    })
    inChunk++
    frame++
  }
  const handOver = (): Chunk => {
    const done: Chunk = { from: frame - inChunk, count: inChunk, frames: chunk.slice(0, inChunk * bodies.length * VALUES), impacts }
    impacts = []
    inChunk = 0
    chunk = new Float32Array(CHUNK * bodies.length * VALUES)
    return done
  }

  const act = (now: number): void => {
    while (events[0] && events[0].at <= now + step / 2) {
      const event = events.shift()
      if (event?.do === 'motor') {
        const entry = joints.get(event.what)
        if (entry) {
          entry.speed = event.speed * (entry.link.kind === 'hinge' ? (2 * Math.PI) / 60 : 1)
          setMotor(entry)
        }
      }
      if (event?.do === 'release') {
        const entry = joints.get(event.what)
        if (entry) {
          world.removeImpulseJoint(entry.joint, true)
          joints.delete(event.what)
        }
        const index = plan.bodies.findIndex(({ id }) => id === event.what)
        const body = bodies[index]
        if (body && plan.bodies[index]?.motion !== 'free' && !free.some((entry) => entry.index === index)) {
          const velocity = body.linvel()
          const spin = body.angvel()
          body.setBodyType(RAPIER.RigidBodyType.Dynamic, true)
          body.setLinvel(velocity, true)
          body.setAngvel(spin, true)
          free.push({ index, drag: plan.bodies[index]?.drag ?? [0, 0, 0] })
          const place = paths.findIndex((entry) => entry.index === index)
          if (place >= 0) paths.splice(place, 1)
        }
      }
    }
    for (const { index, path, position, turn } of paths) {
      const place = placeAt(path, now + step)
      const [x, y, z] = place.turn
      const spun = new Quaternion().setFromEuler(new Euler(x * DEGREES, y * DEGREES, z * DEGREES, 'ZYX')).multiply(new Quaternion(...turn))
      const body = bodies[index]
      body?.setNextKinematicTranslation({ x: position[0] + place.move[0], y: position[1] + place.move[1], z: position[2] + place.move[2] })
      body?.setNextKinematicRotation(spun)
    }
    for (const { index } of free) bodies[index]?.resetForces(true)
    for (const { event, body } of pushes) {
      if (!body || now + step / 2 < event.at || now + step / 2 >= event.at + event.lasts) continue
      body.addForce({ x: event.force[0] * NEWTON, y: event.force[1] * NEWTON, z: event.force[2] * NEWTON }, true)
    }
    if (plan.air) for (const { index, drag } of free) slow(index, drag)
    for (const entry of gears) mesh(entry)
  }

  /** Air pushes back with the square of the speed. Taken over the step, so it can never turn a body round. */
  const slow = (index: number, [ax, ay, az]: Vec3): void => {
    const body = bodies[index]
    const mass = weights[index]?.mass ?? 0
    if (!body || mass <= 0) return
    const turn = body.rotation()
    const velocity = body.linvel()
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z)
    if (speed < 1) return
    const seen = new Vector3(velocity.x, velocity.y, velocity.z).divideScalar(speed).applyQuaternion(new Quaternion(turn.x, turn.y, turn.z, turn.w).invert())
    const area = Math.hypot(ax * seen.x, ay * seen.y, az * seen.z)
    const strength = (0.5 * AIR * area * speed) / mass
    const loss = strength / (1 + strength * step)
    body.addForce({ x: -velocity.x * loss * mass, y: -velocity.y * loss * mass, z: -velocity.z * loss * mass }, true)
  }

  /** The solver has no gears, so this gives both the turn that keeps their teeth together. */
  const mesh = (entry: (typeof gears)[number]): void => {
    const { gear, a, b } = entry
    const { ratio } = gear
    const axisA = new Vector3(...gear.axisA)
    const axisB = new Vector3(...gear.axisB)
    const speedOf = (body: RigidBody, axis: Vector3): number => {
      const { x, y, z } = body.angvel()
      return axis.x * x + axis.y * y + axis.z * z
    }
    const easeOf = (body: RigidBody, index: number, axis: Vector3): number => {
      const weight = weights[index]
      if (!body.isDynamic() || !weight) return 0
      const turn = body.rotation()
      const seen = axis.clone().applyQuaternion(new Quaternion(turn.x, turn.y, turn.z, turn.w).multiply(weight.axes).invert())
      return 1 / Math.max(1e-9, weight.inertia.x * seen.x ** 2 + weight.inertia.y * seen.y ** 2 + weight.inertia.z * seen.z ** 2)
    }
    const slip = speedOf(b, axisB) - ratio * speedOf(a, axisA)
    entry.off += slip * step
    const [easeA, easeB] = [easeOf(a, gear.a, axisA), easeOf(b, gear.b, axisB)]
    const ease = easeB + ratio * ratio * easeA
    if (ease <= 0) return
    const impulse = -(slip + (entry.off * 0.2) / step) / ease
    a.applyTorqueImpulse(axisA.multiplyScalar(-ratio * impulse), true)
    b.applyTorqueImpulse(axisB.multiplyScalar(impulse), true)
  }

  const colliderOf = (handle: number): Collider => world.getCollider(handle)
  const notice = (first: number, second: number, now: number): void => {
    const [a, b] = [owner.get(first) ?? -1, owner.get(second) ?? -1]
    const name = pair(a, b)
    if (a === b || impactCount >= MOST_IMPACTS || now - (lastImpact.get(name) ?? -1) < SAME_IMPACT) return
    world.contactPair(colliderOf(first), colliderOf(second), (manifold) => {
      const point = manifold.numSolverContacts() > 0 ? manifold.solverContactPoint(0) : null
      if (!point || (lastImpact.get(name) ?? -1) === now) return
      const place = new Vector3(point.x, point.y, point.z)
      const normal = manifold.normal()
      const speed = Math.abs(velocityAt(a, place, before).sub(velocityAt(b, place, before)).dot(new Vector3(normal.x, normal.y, normal.z)))
      if (speed < SLOWEST_IMPACT) return
      lastImpact.set(name, now)
      impactCount++
      impacts.push({ at: now, a, b, point: place.toArray(), speed })
    })
  }
  const findOverlaps = (): void => {
    world.forEachCollider((collider) => {
      world.contactPairsWith(collider, (other) => {
        const [a, b] = [owner.get(collider.handle) ?? -1, owner.get(other.handle) ?? -1]
        if (a === b || overlaps.has(pair(a, b))) return
        world.contactPair(collider, other, (manifold) => {
          for (let index = 0; index < manifold.numContacts(); index++) {
            if (manifold.contactDist(index) < -0.02 * plan.unit) overlaps.set(pair(a, b), [a, b])
          }
        })
      })
    })
  }

  record()
  for (let count = 0; count < total; count++) {
    act(count * step)
    bodies.forEach((body, index) => {
      const velocity = body.linvel()
      const spin = body.angvel()
      before.set([velocity.x, velocity.y, velocity.z, spin.x, spin.y, spin.z], index * 6)
    })
    world.step(queue, hooks)
    const now = (count + 1) * step
    if (count === 0) findOverlaps()
    queue.drainCollisionEvents((first, second, started) => {
      if (started) notice(first, second, now)
    })
    if ((count + 1) % every !== 0) continue
    const wild = bodies.findIndex((body) => {
      const { x, y, z } = body.linvel()
      return !(Math.hypot(x, y, z) < TOO_FAST)
    })
    if (wild >= 0) {
      problem = `${plan.bodies[wild]?.name ?? 'Something'} got too fast to calculate, so the run stops at ${now.toFixed(1)} s. Look for parts that overlap or links that pull against each other.`
      break
    }
    record()
    if (inChunk === CHUNK && frame < frames) yield handOver()
  }
  if (inChunk > 0) yield handOver()
  return { overlaps: [...overlaps.values()], problem }
}

/** Everything at once, for tests and for comparing. */
export async function simulateAll(plan: Plan): Promise<{ frames: Float32Array; count: number; impacts: Impact[]; summary: Summary }> {
  const run = simulate(plan)
  const chunks: Chunk[] = []
  for (;;) {
    const next = await run.next()
    if (next.done) {
      const size = chunks.reduce((sum, { frames }) => sum + frames.length, 0)
      const frames = new Float32Array(size)
      let at = 0
      for (const chunk of chunks) {
        frames.set(chunk.frames, at)
        at += chunk.frames.length
      }
      return { frames, count: chunks.reduce((sum, { count }) => sum + count, 0), impacts: chunks.flatMap(({ impacts }) => impacts), summary: next.value }
    }
    chunks.push(next.value)
  }
}

/** Calculates the same again with steps four times as small and says how far apart the two end up. */
export async function compare(plan: Plan): Promise<Comparison> {
  const [coarse, fine] = [await simulateAll(plan), await simulateAll({ ...plan, rate: plan.rate * 4 })]
  const tolerance = plan.unit * 0.05
  const result: Comparison = { most: 0, body: 0, at: 0, apartFrom: null, tolerance }
  for (let frame = 0; frame < Math.min(coarse.count, fine.count); frame++) {
    for (let body = 0; body < plan.bodies.length; body++) {
      const at = (frame * plan.bodies.length + body) * VALUES
      const apart = Math.hypot(...[0, 1, 2].map((axis) => (coarse.frames[at + axis] ?? 0) - (fine.frames[at + axis] ?? 0)))
      if (apart > tolerance) result.apartFrom ??= frame / FRAME_RATE
      if (apart > result.most) Object.assign(result, { most: apart, body, at: frame / FRAME_RATE })
    }
  }
  return result
}
