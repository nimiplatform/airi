import { nimiCanChooseModel, nimiChatModelReady } from '@proj-airi/stage-ui/libs/nimi-session'
import { useNimiPartnersStore } from '@proj-airi/stage-ui/stores/nimi-partners'
import { computed } from 'vue'

/** A partner uses the chat model in Home, even when AIRI has no model of its own. */
export function useChatModelPrompt() {
  const partners = useNimiPartnersStore()
  return computed(() => !partners.partnerMode && nimiCanChooseModel.value && !nimiChatModelReady.value)
}
