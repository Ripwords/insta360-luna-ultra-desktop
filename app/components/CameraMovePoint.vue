<script setup lang="ts">
/** One end of the move: the picture it was set at, and how to set or clear it. */
const { name, isSet, picture, here, pending, fresh, next } = defineProps<{
  name: "A" | "B";
  isSet: boolean;
  picture?: string;
  /** The camera is there now. */
  here: boolean;
  /** The camera is being asked where it points. */
  pending: boolean;
  /** What just happened to it, for a moment. */
  fresh: "set" | "updated" | null;
  /** Setting it is the next step. */
  next: boolean;
}>();
const emit = defineEmits<{ set: []; go: []; clear: [] }>();
</script>

<template>
  <div v-if="isSet" class="w-29 shrink-0">
    <UTooltip :text="`Go to ${name}`">
      <button
        type="button"
        :aria-label="here ? `At ${name}` : `Go to ${name}`"
        class="relative block h-10 w-full overflow-hidden rounded-md bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
        @click="emit('go')"
      >
        <img v-if="picture" :src="picture" alt="" class="size-full object-cover" />
        <span
          v-if="here"
          class="absolute inset-0 rounded-md ring-2 ring-amber-400 ring-inset"
          aria-hidden="true"
        />
        <span
          class="absolute bottom-1 left-1 rounded-sm px-1.5 leading-5 font-medium"
          :class="here ? 'bg-amber-400 text-black' : 'bg-black/75'"
        >
          {{ here ? `At ${name}` : name }}
        </span>
      </button>
    </UTooltip>
    <div class="flex">
      <UButton
        :label="pending ? 'Setting…' : fresh ? `${name} ${fresh}` : 'Set again'"
        color="neutral"
        variant="ghost"
        class="min-w-0 flex-1 justify-center px-0"
        :class="fresh ? 'text-amber-400' : ''"
        :aria-label="`Set again, point ${name}`"
        :aria-disabled="pending"
        @click="emit('set')"
      />
      <UTooltip :text="`Clear ${name}`">
        <UButton
          icon="i-lucide-trash-2"
          color="neutral"
          variant="ghost"
          :aria-label="`Clear ${name}`"
          :aria-disabled="pending"
          @click="emit('clear')"
        />
      </UTooltip>
    </div>
  </div>
  <UButton
    v-else-if="next"
    data-main
    :label="pending ? 'Setting…' : `Set ${name}`"
    color="neutral"
    class="h-18 w-29 shrink-0 justify-center"
    :aria-disabled="pending"
    @click="emit('set')"
  />
  <div
    v-else
    class="flex h-18 w-29 shrink-0 items-center justify-center rounded-md border border-dashed border-white/30 text-white/60"
  >
    {{ name }}
  </div>
</template>
