import type { VRMAnimation } from '@pixiv/three-vrm-animation'
import type { VRMExpression, VRMExpressionManager } from '@pixiv/three-vrm-core'
import type { AnimationAction, Mesh } from 'three'

// Match VRMLoaderPlugin. The separate core bundle has its own constructors.
import { VRMExpressionMorphTargetBind } from '@pixiv/three-vrm'
import { Vector3 } from 'three'

/**
 * Some models contain the same pose as a full face and as three separate
 * shapes. Names only locate candidates. Check the position deltas on every
 * primitive before using the original brow and eye shapes during speech.
 */
function upperFaceIndices(mesh: Mesh, full: number, vowels: VRMExpressionMorphTargetBind[]) {
  const geometry = mesh.geometry
  const names = mesh.morphTargetDictionary
  const targets = geometry.morphAttributes.position
  if (!names || !targets || !geometry.morphTargetsRelative)
    return
  const key = Object.keys(names).find(name => names[name] === full && name.includes('_ALL_'))
  if (!key)
    return
  const [brow, eyes, mouth] = ['BRW', 'EYE', 'MTH'].map(part => names[key.replace('_ALL_', `_${part}_`)])
  if (new Set([full, brow, eyes, mouth]).size !== 4)
    return
  const shape = targets[full]
  if (!shape || [brow, eyes, mouth].some(index => targets[index]?.count !== shape.count || mesh.morphTargetInfluences?.[index] == null))
    return
  // Relative vertex coordinates are in metres. Allow ten micrometres of
  // export rounding, but keep the mouth separate from the upper face.
  const tolerance = 1e-5
  const speech = vowels.filter(bind => bind.primitives.includes(mesh)).map(bind => targets[bind.index])
  let upperMoves = false
  let matchesVowel = false
  for (let i = 0; i < shape.count; i++) {
    let lips = false
    let upper = false
    for (let axis = 0; axis < 3; axis++) {
      const b = targets[brow].getComponent(i, axis)
      const e = targets[eyes].getComponent(i, axis)
      const m = targets[mouth].getComponent(i, axis)
      const difference = shape.getComponent(i, axis) - b - e - m
      if (!Number.isFinite(difference) || Math.abs(difference) > tolerance)
        return
      lips ||= Math.abs(m) > tolerance
      upper ||= Math.abs(b) > tolerance || Math.abs(e) > tolerance
    }
    if (lips && upper)
      return
    upperMoves ||= upper
    if (lips && !matchesVowel) {
      matchesVowel = speech.some(target => target?.count === shape.count && (
        Math.abs(target.getX(i)) > tolerance || Math.abs(target.getY(i)) > tolerance || Math.abs(target.getZ(i)) > tolerance
      ))
    }
  }
  return { indices: [brow, eyes], upperMoves, matchesVowel }
}

/**
 * Switch only the selected expression's bindings. Keep the model's blink
 * rules and restore the original bindings when playback or the action ends.
 */
function speechBindings(expression: VRMExpression, vowels: VRMExpressionMorphTargetBind[]) {
  const original = [...expression.binds]
  const upper: VRMExpressionMorphTargetBind[] = []
  let upperMoves = false
  let matchesVowel = false
  for (const bind of original) {
    if (!(bind instanceof VRMExpressionMorphTargetBind))
      return
    for (const mesh of bind.primitives) {
      const split = upperFaceIndices(mesh, bind.index, vowels)
      if (!split)
        return
      upperMoves ||= split.upperMoves
      matchesVowel ||= split.matchesVowel
      for (const index of split.indices)
        upper.push(new VRMExpressionMorphTargetBind({ primitives: [mesh], index, weight: bind.weight }))
    }
  }
  if (!upperMoves || !matchesVowel)
    return
  const override = expression.overrideMouth
  let applied = false
  return (speaking: boolean) => {
    if (speaking === applied)
      return
    expression.clearAppliedWeight()
    for (const bind of applied ? upper : original)
      expression.deleteBind(bind)
    for (const bind of speaking ? upper : original)
      expression.addBind(bind)
    expression.overrideMouth = speaking ? 'none' : override
    applied = speaking
  }
}

/**
 * A head touch can move the same lids as an authored blink. Check the
 * local eye shape against the model's actual blink, smile and vowel targets.
 */
function localSmile(manager: VRMExpressionManager, animation: VRMAnimation, vowels: VRMExpressionMorphTargetBind[]) {
  const { preset, custom } = animation.expressionTracks
  if (!preset.has('blink') || preset.has('happy') || custom.has('happy'))
    return
  const smile = manager.getExpression('happy')
  const blink = manager.getExpression('blink')
  if (!blink || !smile || smile.overrideBlink !== 'none' || smile.overrideMouth !== 'none' || smile.binds.length !== 1)
    return
  const [full] = smile.binds
  if (!(full instanceof VRMExpressionMorphTargetBind) || full.weight <= 0)
    return
  const { primitives, index, weight } = full
  const names = primitives[0]?.morphTargetDictionary
  if (!names)
    return
  const family = Object.keys(names).find(name => names[name] === index && name.includes('_ALL_'))
  if (!family)
    return
  const name = family.replace('_ALL_', '_EYE_')
  const eyes = names[name]
  if (eyes == null || eyes === index)
    return

  const eye = new Vector3()
  const lid = new Vector3()
  const delta = new Vector3()
  let matched = 0
  let other = 0
  let direction = 0
  for (const mesh of primitives) {
    const targets = mesh.geometry.morphAttributes.position
    const close = blink.binds.find(bind => bind instanceof VRMExpressionMorphTargetBind && bind.primitives.includes(mesh))
    if (!targets || !mesh.geometry.morphTargetsRelative || mesh.morphTargetDictionary?.[family] !== index
      || mesh.morphTargetDictionary[name] !== eyes || mesh.morphTargetInfluences?.[eyes] == null
      || !(close instanceof VRMExpressionMorphTargetBind) || close.weight <= 0 || close.index === eyes) {
      return
    }
    const speech = vowels.filter(bind => bind.primitives.includes(mesh))
    const count = mesh.geometry.attributes.position.count
    if (![eyes, index, close.index].every(i => targets[i]?.count === count) || speech.some(bind => bind.index === eyes))
      return
    for (let i = 0; i < count; i++) {
      const strength = eye.fromBufferAttribute(targets[eyes], i).lengthSq()
      if (strength <= 1e-12)
        continue
      const shared = lid.fromBufferAttribute(targets[close.index], i).lengthSq() > 1e-12
      if (!shared && speech.some(bind => targets[bind.index] && delta.fromBufferAttribute(targets[bind.index], i).lengthSq() > 1e-12))
        return
      // Most of the movement must match the smile within ten micrometres
      // on vertices that the blink also moves, in the direction of closure.
      if (shared && delta.fromBufferAttribute(targets[index], i).distanceToSquared(eye) <= 1e-10)
        matched += strength
      else
        other += strength
      direction += eye.dot(lid)
    }
  }
  if (!(matched > other) || !(direction > 0))
    return

  const local = new VRMExpressionMorphTargetBind({ primitives, index: eyes, weight })
  const correction = {
    applyWeight: (value: number) => local.applyWeight(-value * blink.outputWeight),
    clearAppliedWeight: () => local.clearAppliedWeight(),
  }
  let attached = false
  return (running: boolean) => {
    const active = running && blink.outputWeight > 0 && smile.outputWeight > 0
    if (attached === active)
      return
    attached = active
    if (active) {
      smile.addBind(correction)
    }
    else {
      correction.clearAppliedWeight()
      smile.deleteBind(correction)
    }
  }
}

/**
 * A mixer can skip a held value after speech clears it. Sample the approved
 * linear tracks at the current action time. Speech owns vowels through pauses.
 */
export function createListeningFace(manager: VRMExpressionManager | null | undefined, animation: VRMAnimation) {
  const tracks = [...animation.expressionTracks.preset, ...animation.expressionTracks.custom]
  if (!tracks.length)
    return
  if (!manager)
    throw new Error('The model has no facial expressions for this motion.')

  const vowels = manager.mouthExpressionNames.flatMap(name => manager.getExpression(name)?.binds ?? [])
    .filter((bind): bind is VRMExpressionMorphTargetBind => bind instanceof VRMExpressionMorphTargetBind && bind.weight > 0)
  const protectBlink = localSmile(manager, animation, vowels)
  const channels = tracks.map(([name, track]) => {
    const expression = manager.getExpression(name)
    if (!expression?.binds.some(bind => !(bind instanceof VRMExpressionMorphTargetBind)
      || (bind.weight > 0 && bind.primitives.some(mesh => mesh.morphTargetInfluences?.[bind.index] != null)))) {
      throw new Error(`The model cannot apply the ${name} expression in this motion.`)
    }
    const controlsMouth = expression.overrideMouth !== 'none'
    return {
      name,
      controlsMouth,
      isolate: controlsMouth ? speechBindings(expression, vowels) : undefined,
      vowel: manager.mouthExpressionNames.includes(name),
      curve: track.InterpolantFactoryMethodLinear(new Float32Array(1)),
    }
  })

  return {
    update(action: AnimationAction, speaking: boolean, hasVisemes: boolean) {
      const running = action.isRunning()
      for (const { name, controlsMouth, isolate, vowel, curve } of channels) {
        isolate?.(running && speaking)
        if (!running)
          continue
        if (vowel && speaking) {
          if (!hasVisemes)
            manager.setValue(name, 0)
          continue
        }
        // Without a verified split, suppress a conflicting full face for
        // the phrase so the eyes do not pulse with the speaker's volume.
        manager.setValue(name, speaking && controlsMouth && !isolate ? 0 : curve.evaluate(action.time)[0])
      }
      protectBlink?.(running)
    },
    dispose() {
      protectBlink?.(false)
      for (const channel of channels)
        channel.isolate?.(false)
    },
  }
}
