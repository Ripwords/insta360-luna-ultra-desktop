<script setup lang="ts">
import { useTimeoutFn } from "@vueuse/core";
import { CONTROL_ABILITIES } from "~/utils/localControl";

const { available, enabled, port, connection, busy, error, setEnabled, setPort, apply } =
  useLocalControl();

const switchId = useId();
const advanced = useTemplateRef("advanced");
const draft = ref(String(port.value));
const retry = computed(() => !!error.value && draft.value === String(port.value));

watch(port, (next) => (draft.value = String(next)));
watchPostEffect(() => {
  if (error.value && advanced.value) advanced.value.open = true;
});

function submitPort() {
  if (retry.value) return apply();
  return setPort(/^\d+$/.test(draft.value) ? Number(draft.value) : NaN);
}

const status = ref("");
const copyProblem = "Could not copy. Select the text and copy it manually.";
const copied = ref("");
const failed = ref("");
const { start, stop } = useTimeoutFn(
  () => {
    copied.value = "";
    status.value = "";
  },
  2000,
  { immediate: false },
);

function resetCopy() {
  stop();
  copied.value = "";
  failed.value = "";
}

async function copy(value: string) {
  resetCopy();
  status.value = "";
  try {
    await navigator.clipboard.writeText(value);
    copied.value = value;
    status.value = "Copied.";
    start();
  } catch {
    failed.value = value;
    status.value = copyProblem;
  }
}

const progress = computed(() => {
  if (!busy.value) return "";
  if (!enabled.value) return "Stopping local control…";
  return connection.value ? "Changing port…" : "Starting local control…";
});

const problem = computed(() => {
  if (!error.value) return "";
  if (!enabled.value) return `Could not switch off local control. ${error.value}`;
  if (!connection.value) return `Could not start local control. ${error.value}`;
  return `${error.value} The current address still works.`;
});

watch([progress, problem, connection], () => {
  resetCopy();
  status.value =
    progress.value || problem.value || (connection.value ? "Local control is ready." : "");
});
</script>

<template>
  <SettingsSection v-if="available" title="Local control" :label-for="switchId">
    <div class="flex min-h-8 items-center justify-between gap-4">
      <p class="min-w-0">Let other apps on this computer control the camera.</p>
      <USwitch
        :id="switchId"
        :model-value="enabled"
        :loading="busy"
        :disabled="busy"
        size="md"
        :ui="{ base: 'focus-visible:outline-primary focus-visible:outline-offset-2' }"
        class="shrink-0"
        @update:model-value="setEnabled"
      />
      <span role="status" class="sr-only">{{ status }}</span>
    </div>
    <p v-if="progress" class="text-muted">{{ progress }}</p>
    <div v-if="problem && !(enabled && connection)" class="flex items-center justify-between gap-3">
      <p class="min-w-0 wrap-anywhere text-error">{{ problem }}</p>
      <UButton
        v-if="!enabled"
        size="md"
        label="Try again"
        color="neutral"
        variant="outline"
        class="shrink-0"
        @click="apply"
      />
    </div>

    <template v-if="enabled && connection">
      <p>
        Only apps on this computer can connect.
        <strong class="font-semibold text-highlighted">There’s no password</strong>, so any of them
        can control the camera. They can’t delete or download files.
      </p>
      <div class="space-y-2">
        <p class="text-muted">Paste this address into your AI assistant’s MCP settings.</p>
        <div class="flex items-center justify-between gap-2 rounded-lg bg-muted p-2">
          <code class="min-w-0 pl-1 wrap-anywhere text-highlighted select-all">{{
            connection.mcpUrl
          }}</code>
          <UButton
            size="md"
            aria-label="Copy MCP address"
            :icon="copied === connection.mcpUrl ? 'i-lucide-check' : 'i-lucide-copy'"
            :label="copied === connection.mcpUrl ? 'Copied' : 'Copy'"
            class="w-18 shrink-0 justify-center rounded-sm min-[400px]:w-24"
            :ui="{ leadingIcon: 'max-[400px]:hidden' }"
            @click="copy(connection.mcpUrl)"
          />
        </div>
        <p v-if="failed === connection.mcpUrl" class="text-error">{{ copyProblem }}</p>
        <UButton
          size="md"
          aria-label="Copy JSON setup"
          :icon="copied === connection.mcpConfig ? 'i-lucide-check' : 'i-lucide-braces'"
          :label="copied === connection.mcpConfig ? 'Copied JSON setup' : 'Copy JSON setup'"
          color="neutral"
          variant="link"
          class="px-0"
          @click="copy(connection.mcpConfig)"
        />
        <template v-if="failed === connection.mcpConfig">
          <p class="text-error">{{ copyProblem }}</p>
          <pre class="wrap-anywhere whitespace-pre-wrap select-all">{{ connection.mcpConfig }}</pre>
        </template>
      </div>

      <p class="text-muted">
        Keep the preview running on the Camera page for the picture, gimbal and tracking.
      </p>
    </template>

    <div
      v-if="enabled && (connection || error)"
      class="divide-y divide-default border-t border-default"
    >
      <template v-if="connection">
        <details>
          <summary>What apps can do</summary>
          <ul class="list-disc space-y-1 pb-3 pl-5 text-muted">
            <li v-for="ability in CONTROL_ABILITIES" :key="ability">{{ ability }}</li>
          </ul>
        </details>
        <details>
          <summary>Buttons and scripts</summary>
          <ul class="divide-y divide-muted pb-2">
            <li v-for="address in connection.addresses" :key="address.url" class="py-2">
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p>{{ address.label }}</p>
                  <p class="font-mono break-all text-muted">
                    {{ address.method }} <span class="select-all">{{ address.url }}</span>
                  </p>
                </div>
                <UButton
                  size="md"
                  :icon="copied === address.url ? 'i-lucide-check' : 'i-lucide-copy'"
                  :aria-label="`Copy ${address.label}`"
                  color="neutral"
                  variant="ghost"
                  class="shrink-0"
                  @click="copy(address.url)"
                />
              </div>
              <p v-if="failed === address.url" class="text-error">{{ copyProblem }}</p>
            </li>
          </ul>
        </details>
      </template>
      <details ref="advanced">
        <summary>Advanced</summary>
        <form class="pt-1" @submit.prevent="submitPort">
          <UFormField
            name="port"
            label="Port"
            :help="error ? undefined : 'Change this only if the port is in use.'"
            :error="connection && problem ? problem : undefined"
            :ui="{ error: 'wrap-anywhere' }"
          >
            <div class="flex flex-wrap items-center gap-2">
              <UInput
                v-model="draft"
                size="md"
                name="port"
                inputmode="numeric"
                autocomplete="off"
                :disabled="busy"
                class="w-28 min-w-0 font-mono"
              />
              <UButton
                size="md"
                type="submit"
                :label="retry ? 'Try again' : 'Apply port'"
                color="neutral"
                variant="outline"
                :disabled="busy || (!error && draft === String(port))"
              />
            </div>
          </UFormField>
        </form>
      </details>
    </div>
  </SettingsSection>
</template>
