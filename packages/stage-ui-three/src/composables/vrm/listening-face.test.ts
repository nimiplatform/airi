import { VRMExpression, VRMExpressionManager, VRMExpressionMorphTargetBind } from '@pixiv/three-vrm'
import { createVRMAnimationExpressionTracks, VRMAnimation } from '@pixiv/three-vrm-animation'
import { AnimationClip, AnimationMixer, Float32BufferAttribute, Group, LoopOnce, Mesh, NumberKeyframeTrack, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'

import { advanceVrmMotion } from './animation'
import { createListeningFace } from './listening-face'

function face(parts?: 'separate' | 'overlap' | 'incomplete' | 'mislabeled', localSmile = false) {
  const scene = new Group()
  const mesh = new Mesh()
  mesh.morphTargetInfluences = [0, 0, 0]
  if (parts) {
    mesh.morphTargetDictionary = { Fcl_ALL_Joy: 0, aa: 1, blink: 2, Fcl_BRW_Joy: 3, Fcl_EYE_Joy: 4, Fcl_MTH_Joy: 5 }
    if (parts === 'mislabeled') {
      mesh.morphTargetDictionary.Fcl_EYE_Joy = 5
      mesh.morphTargetDictionary.Fcl_MTH_Joy = 4
    }
    mesh.morphTargetInfluences.push(0, 0, 0)
    mesh.geometry.morphTargetsRelative = true
    const delta = (brow: number, eye: number, jaw: number) => new Float32BufferAttribute([brow, 0, 0, 0, eye, 0, 0, jaw, 0], 3)
    mesh.geometry.setAttribute('position', delta(0, 0, 0))
    mesh.geometry.morphAttributes.position = [
      delta(1, 1, 1),
      delta(0, 0, 2),
      delta(0, 1, 0),
      delta(1, 0, 0),
      delta(0, 1, parts === 'overlap' ? 0.5 : 0),
      delta(0, 0, parts === 'incomplete' ? 0.7 : parts === 'overlap' ? 0.5 : 1),
    ]
  }
  const manager = new VRMExpressionManager()
  const animation = new VRMAnimation()
  const names = ['happy', 'aa', 'blink'] as const
  for (const [index, name] of names.entries()) {
    const expression = new VRMExpression(name)
    expression.addBind(new VRMExpressionMorphTargetBind({ primitives: [mesh], index, weight: 1 }))
    if (name === 'happy' && !localSmile) {
      expression.overrideBlink = 'blend'
      expression.overrideMouth = 'blend'
    }
    scene.add(expression)
    manager.registerExpression(expression)
    if (localSmile && name === 'happy')
      continue
    const weight = [0.6, 0.5, 1][index]
    animation.expressionTracks.preset.set(name, new NumberKeyframeTrack(name, [0, 0.5, 2, 3], [0, weight, weight, 0]))
  }
  const tracks = createVRMAnimationExpressionTracks(animation, manager)
  const clip = new AnimationClip('Listening', 3, [...tracks.preset.values()])
  const cue = new AnimationMixer(scene).clipAction(clip).setLoop(LoopOnce, 1).play()
  const pose = createListeningFace(manager, animation)
  function frame(delta: number, speech?: number) {
    advanceVrmMotion(undefined, cue, delta)
    if (speech !== undefined)
      manager.setValue('aa', speech)
    pose?.update(cue, speech !== undefined, Boolean(speech))
    manager.update()
    return [...mesh.morphTargetInfluences!]
  }
  return { frame, manager, cue, animation, pose, mesh }
}

describe('listening expressions', () => {
  it('keeps a local smile on the lips and brow without closing the lids twice', () => {
    const { frame, manager, cue, pose, mesh } = face('separate', true)
    const happy = manager.getExpression('happy')!
    const original = [...happy.binds]
    const vertex = (index: number) => mesh.getVertexPosition(index, new Vector3())
    manager.setValue('happy', 0.7)
    frame(0.25, 0.4)
    expect(vertex(1).y).toBeCloseTo(0.5 + 0.7 * 0.5)
    frame(0.25, 0.4)
    expect(vertex(1).y).toBeCloseTo(1)
    expect(vertex(2).y).toBeCloseTo(0.7 + 2 * 0.4)
    expect(vertex(0).x).toBeCloseTo(0.7)
    frame(0.1, 0)
    expect(vertex(1).y).toBeCloseTo(1)
    expect(vertex(2).y).toBeCloseTo(0.7)
    cue.stop()
    frame(0, 0)
    expect(vertex(1).y).toBeCloseTo(0.7)
    expect(happy.binds).toEqual(original)
    cue.reset().play()
    frame(0.5)
    pose?.dispose()
    expect(happy.binds).toEqual(original)
    expect(mesh.morphTargetInfluences?.[4]).toBe(0)
  })

  it.each(['overlap', 'mislabeled'] as const)('leaves the model in control with %s eye and lip targets', (parts) => {
    const { manager, frame, mesh } = face(parts, true)
    manager.setValue('happy', 0.7)
    frame(1)
    expect(mesh.getVertexPosition(1, new Vector3()).y).toBeCloseTo(1.7)
    expect(manager.getExpression('happy')?.binds).toHaveLength(1)
  })

  it.each(['no eye shape', 'opens the lid', 'no blink track', 'native override'] as const)('keeps native expression rules for %s', (reason) => {
    const { manager, mesh, animation, pose, cue } = face('separate', true)
    pose?.dispose()
    const happy = manager.getExpression('happy')!
    if (reason === 'no eye shape')
      delete mesh.morphTargetDictionary!.Fcl_EYE_Joy
    if (reason === 'opens the lid')
      mesh.geometry.morphAttributes.position![2].setY(1, -1)
    if (reason === 'no blink track')
      animation.expressionTracks.preset.delete('blink')
    if (reason === 'native override')
      happy.overrideBlink = 'blend'
    const next = createListeningFace(manager, animation)
    manager.setValue('happy', 0.7)
    advanceVrmMotion(undefined, cue, 1)
    next?.update(cue, false, false)
    manager.update()
    expect(happy.binds).toHaveLength(1)
    expect(mesh.morphTargetInfluences?.[4]).toBe(0)
    next?.dispose()
  })

  it('does not take control without a listening blink or when the clip owns the smile', () => {
    const { manager, animation, cue, pose, mesh } = face('separate')
    const happy = manager.getExpression('happy')!
    happy.overrideBlink = 'none'
    happy.overrideMouth = 'none'
    pose?.dispose()
    const authored = createListeningFace(manager, animation)
    advanceVrmMotion(undefined, cue, 1)
    manager.setValue('happy', 0.7)
    authored?.update(cue, false, false)
    manager.update()
    expect(mesh.getVertexPosition(1, new Vector3()).y).toBeCloseTo(1.6)
    authored?.dispose()
    animation.expressionTracks.preset.clear()
    expect(createListeningFace(manager, animation)).toBeUndefined()
    manager.setValue('happy', 0.7)
    manager.setValue('blink', 0)
    manager.update()
    expect(mesh.getVertexPosition(1, new Vector3()).y).toBeCloseTo(0.7)
  })

  it('restores the current pose after the speech driver clears a held vowel', () => {
    const { frame, manager } = face()
    expect(frame(1)).toEqual([expect.closeTo(0.6), expect.closeTo(0.2), expect.closeTo(0.4)])
    expect(frame(0.1, 0.8)[1]).toBeCloseTo(0.8)
    expect(frame(0.1, 0)[1]).toBe(0)
    manager.setValue('aa', 0)
    expect(frame(0.1)).toEqual([expect.closeTo(0.6), expect.closeTo(0.2), expect.closeTo(0.4)])
  })

  it('samples the current frame during speech and returns control when the action ends', () => {
    const { frame, manager, cue } = face()
    frame(1)
    for (let index = 0; index < 60; index++)
      expect(frame(0.01, 0.8)[1]).toBeCloseTo(0.8)
    frame(0.6, 0.5)
    expect(frame(0.3)).toEqual([expect.closeTo(0.3), expect.closeTo(0.175), expect.closeTo(0.35)])
    cue.stop()
    manager.setValue('happy', 0.4)
    expect(frame(0.1)[0]).toBeCloseTo(0.4)
  })

  it('keeps the authored eyes and brow while the mouth follows a full phrase including silence', () => {
    const { frame, manager, cue } = face('separate')
    const upper = [expect.closeTo(0.6), expect.closeTo(0.6), 0]
    expect(frame(1, 0)).toEqual([0, 0, expect.closeTo(0.4), ...upper])
    expect(frame(0.1, 0.8)).toEqual([0, 0.8, expect.closeTo(0.4), ...upper])
    expect(frame(0.1, 0)).toEqual([0, 0, expect.closeTo(0.4), ...upper])
    expect(frame(0.1)).toEqual([expect.closeTo(0.6), expect.closeTo(0.2), expect.closeTo(0.4), 0, 0, 0])
    frame(0.1, 0.8)
    cue.stop()
    expect(frame(0.1).slice(3)).toEqual([0, 0, 0])
    expect(manager.getExpression('happy')?.overrideMouth).toBe('blend')
  })

  it('restores the original bindings when the stage unloads during speech', () => {
    const { frame, manager, pose } = face('separate')
    const happy = manager.getExpression('happy')!
    const original = [...happy.binds]
    frame(1, 0)
    expect(happy.binds).toHaveLength(2)
    pose?.dispose()
    expect(happy.binds).toEqual(original)
    expect(happy.overrideMouth).toBe('blend')
  })

  it.each(['incomplete', 'overlap', 'mislabeled'] as const)('keeps speech in control when a model has %s facial parts', (parts) => {
    const { frame } = face(parts)
    expect(frame(1, 0)).toEqual([0, 0, 1, 0, 0, 0])
    expect(frame(0.1, 0.8)).toEqual([0, 0.8, 1, 0, 0, 0])
    expect(frame(0.1)[0]).toBeCloseTo(0.6)
  })

  it('rejects a track with no binding on the selected face', () => {
    const { manager, animation } = face()
    manager.unregisterExpression(manager.getExpression('aa')!)
    expect(() => createListeningFace(manager, animation)).toThrow('aa')
    manager.registerExpression(new VRMExpression('aa'))
    expect(() => createListeningFace(manager, animation)).toThrow('aa')
  })

  it('keeps a live mouth visible when the model blocks it under a smile', () => {
    const { frame, manager } = face()
    manager.getExpression('happy')!.overrideMouth = 'block'
    expect(frame(1, 0.8)[1]).toBeCloseTo(0.8)
    expect(frame(0.1, 0)[1]).toBe(0)
    expect(frame(0.1)[0]).toBeCloseTo(0.6)
  })
})
