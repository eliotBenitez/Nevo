<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isPluginFrameUrl } from '@nevo/editor/plugin-host/pluginFrameUrl'

const MAX_FRAME_PAYLOAD_BYTES = 256 * 1024

const props = withDefaults(defineProps<{
  src: string
  pluginId: string
  locale: string
  theme: 'light' | 'dark'
  route?: string
  params?: Record<string, string>
  invokeHandler?: (event: { type: string; payload: unknown }) => Promise<unknown>
  supported?: boolean
  unsupportedLabel?: string
}>(), {
  route: '',
  params: () => ({}),
  invokeHandler: undefined,
  supported: true,
  unsupportedLabel: '',
})

const emit = defineEmits<{
  event: [payload: { type: string; payload: unknown }]
}>()

const frame = ref<HTMLIFrameElement | null>(null)
const safeSrc = computed(() => (props.supported !== false && isPluginFrameUrl(props.src) ? props.src : ''))
let unmounted = false

function postToFrame(message: Record<string, unknown>): void {
  frame.value?.contentWindow?.postMessage({
    protocolVersion: '2.0',
    ...message,
  }, '*')
}

function sendContext(): void {
  postToFrame({
    type: 'context',
    pluginId: props.pluginId,
    locale: props.locale,
    theme: props.theme,
    route: props.route,
    params: props.params,
  })
}

function onMessage(event: MessageEvent): void {
  const target = frame.value?.contentWindow
  if (!target || event.source !== target) return
  const message = event.data
  if (!message || typeof message !== 'object' || message.protocolVersion !== '2.0') return
  if (typeof message.type !== 'string' || message.type.length > 120) return
  const rawPayload = message.payload && typeof message.payload === 'object' && !Array.isArray(message.payload)
    ? message.payload as { requestId?: unknown; type?: unknown; payload?: unknown }
    : null
  const replyInvokeError = (error: string) => {
    if (message.type !== 'invoke' || typeof rawPayload?.requestId !== 'string' || !rawPayload.requestId) return
    postToFrame({
      type: 'invokeResult',
      payload: { requestId: rawPayload.requestId, ok: false, error },
    })
  }
  let encoded: string
  try {
    encoded = JSON.stringify(message.payload ?? null)
  } catch {
    replyInvokeError('Plugin view invoke payload is not serializable')
    return
  }
  if (new TextEncoder().encode(encoded).byteLength > MAX_FRAME_PAYLOAD_BYTES) {
    replyInvokeError('Plugin view invoke payload exceeds limit')
    return
  }

  if (message.type === 'ready') {
    sendContext()
    return
  }

  if (message.type === 'invoke') {
    if (!rawPayload) return
    const requestId = typeof rawPayload.requestId === 'string' ? rawPayload.requestId : ''
    const invokeType = typeof rawPayload.type === 'string' ? rawPayload.type : ''
    if (!requestId || !invokeType || invokeType.length > 120) {
      replyInvokeError('Plugin view invoke message is invalid')
      return
    }
    if (!props.invokeHandler) {
      postToFrame({
        type: 'invokeResult',
        payload: { requestId, ok: false, error: 'Plugin view invoke handler is unavailable' },
      })
      return
    }
    const expectedSource = event.source
    const expectedSrc = props.src
    const isStaleTarget = () =>
      unmounted || props.src !== expectedSrc || frame.value?.contentWindow !== expectedSource
    void props.invokeHandler({ type: invokeType, payload: rawPayload.payload ?? null })
      .then((result) => {
        if (isStaleTarget()) return
        const resultJson = JSON.stringify(result ?? null)
        if (new TextEncoder().encode(resultJson).byteLength > MAX_FRAME_PAYLOAD_BYTES) {
          throw new Error('Plugin view invoke response exceeds payload limit')
        }
        postToFrame({
          type: 'invokeResult',
          payload: { requestId, ok: true, result: result ?? null },
        })
      })
      .catch((error) => {
        if (isStaleTarget()) return
        postToFrame({
          type: 'invokeResult',
          payload: {
            requestId,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
        })
      })
    return
  }

  emit('event', { type: message.type, payload: message.payload })
}

onMounted(() => {
  globalThis.addEventListener('message', onMessage)
})
onBeforeUnmount(() => {
  unmounted = true
  globalThis.removeEventListener('message', onMessage)
})
watch(() => [props.locale, props.theme, props.route, JSON.stringify(props.params)], sendContext)
</script>

<template>
  <div v-if="supported === false || !safeSrc" class="sandbox-plugin-frame__unsupported" role="status">
    {{ unsupportedLabel ?? '' }}
  </div>
  <iframe
    v-else
    ref="frame"
    class="sandbox-plugin-frame"
    :src="safeSrc"
    :title="pluginId"
    sandbox="allow-scripts"
    referrerpolicy="no-referrer"
    @load="sendContext"
  />
</template>

<style scoped>
.sandbox-plugin-frame {
  width: 100%;
  height: 100%;
  border: 0;
  color-scheme: light dark;
}

.sandbox-plugin-frame__unsupported {
  display: grid;
  min-height: 12rem;
  place-items: center;
  color: var(--text-muted);
}
</style>
