import { VRMExpression, VRMExpressionManager, VRMExpressionMorphTargetBind } from '@pixiv/three-vrm'
import { createVRMAnimationExpressionTracks, VRMAnimation } from '@pixiv/three-vrm-animation'
import { AnimationClip, AnimationMixer, Float32BufferAttribute, Group, LoopOnce, Mesh, NumberKeyframeTrack } from 'three'
import { describe, expect, it } from 'vitest'

import { advanceVrmMotion } from './animation'
import { createListeningFace } from './listening-face'

function face(parts?: 'separate' | 'overlap' | 'incomplete' | 'mislabeled') {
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
    if (name === 'happy') {
      expression.overrideBlink = 'blend'
      expression.overrideMouth = 'blend'
    }
    scene.add(expression)
    manager.registerExpression(expression)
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
  return { frame, manager, cue, animation, pose }
}

describe('listening expressions', () => {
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
