import type { GenerateText } from '@proj-airi/agents'

import { prepareNimiChat } from '../libs/nimi-chat'
import { isNimiSession } from '../libs/nimi-session'
import { useConsciousnessStore } from '../stores/modules/consciousness'
import { useHearingStore } from '../stores/modules/hearing'
import { useTextGeneration } from './text-generation'

/**
 * The chat model of voice text tasks, such as the end judge and the transcript rewrite.
 *
 * Both tasks use one model: the Hearing rephrase Provider when one is set, and otherwise the chat model of the
 * consciousness module. They are short tasks of voice input, so one setting selects a fast model for both.
 *
 * Returns:
 * - `select`, which reads the current Provider and model, or undefined when neither setting has one.
 * - `generateText`, which sends a conversation through the LLM store. The store remembers Provider compatibility.
 */
export function useVoiceTextModel() {
  const consciousness = useConsciousnessStore()
  const hearing = useHearingStore()
  const { generateText } = useTextGeneration()

  async function select(signal: AbortSignal) {
    if (isNimiSession()) {
      const chat = await prepareNimiChat(signal, 'sync')
      const generate: GenerateText = async (conversation, abortSignal, tools) => {
        if (tools?.length)
          throw new Error('Voice transcription tasks cannot run tools.')
        let reply = ''
        await chat.streamConversation(conversation, {
          abortSignal,
          onStreamEvent(event) {
            if (event.type === 'text-delta')
              reply += event.text
          },
        })
        return reply
      }
      return { model: chat.model, providerId: chat.providerId, generate }
    }
    const providerId = hearing.rephraseProvider || consciousness.activeProvider
    const model = hearing.rephraseProvider ? hearing.rephraseModel : consciousness.activeModel
    return providerId && model ? { providerId, model, generate: generateText({ providerId, model }) } : undefined
  }

  return { select }
}
