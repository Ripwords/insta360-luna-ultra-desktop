<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from "reka-ui";
import type { WheelStep } from "~/utils/cameraLabels";

export interface PickerColumn {
  id: string;
  label: string;
  steps: WheelStep[];
  /** What the camera says it is on. Undefined when it has not said. */
  current: string | undefined;
  /** Keep the first step, Auto, in view above the rest. */
  pinned?: boolean;
  /** The step to scroll to, when it is not the current one. */
  openAt?: string;
  /** The current value in words, for a column with nothing to choose. */
  value: string;
  editable: boolean;
  /** Something to know before choosing, kept behind an icon. */
  note: string | null;
  /** Why nothing can be chosen right now. */
  locked: string | null;
  mark: { icon: string; color: string; text: string } | null;
}

/**
 * The panel over one reading of the settings bar: a list for each setting in it,
 * side by side, so a resolution and its frame rate are set in one go.
 *
 * With a single list a choice closes it, because the decision is made. With
 * several it stays until dismissed. Being modal, a press outside only closes
 * it: that press must not also steer the gimbal underneath.
 */
const { label, columns } = defineProps<{ label: string; columns: PickerColumn[] }>();

const emit = defineEmits<{ select: [id: string, value: string] }>();
const open = defineModel<boolean>("open", { default: false });

const panel = useTemplateRef("panel");
const helpId = useId();

const lists = () => [...(panel.value?.querySelectorAll<HTMLElement>("[role='listbox']") ?? [])];
const optionsIn = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>("[role='option']")];

/** The one option of a list that Tab reaches. The arrow keys move between the rest. */
function start(column: PickerColumn): number {
  const chosen = column.steps.findIndex((step) => step.value === column.current);
  return Math.max(0, chosen);
}
const startIn = (list: HTMLElement) =>
  list.querySelector<HTMLElement>("[role='option'][tabindex='0']");

/** Said once under the lists: the only thing here that stops a choice. */
const lockedBecause = computed(() => columns.find(({ locked }) => locked)?.locked ?? null);

/** Long lists (shutter has 49 stops) open scrolled somewhere arbitrary otherwise. */
function onOpen(event: Event) {
  event.preventDefault();
  for (const list of lists()) {
    const column = columns.find(({ label: name }) => name === list.getAttribute("aria-label"));
    const at = column?.steps.findIndex((step) => step.value === column.openAt) ?? -1;
    const option = optionsIn(list)[at] ?? startIn(list);
    if (option) list.scrollTop = option.offsetTop - (list.clientHeight - option.offsetHeight) / 2;
  }
  const first = lists()[0];
  if (first) startIn(first)?.focus({ preventScroll: true });
}

function onKey(event: KeyboardEvent) {
  if (event.key === "Escape") {
    // Whatever is open below this panel has its own Escape
    event.preventDefault();
    event.stopPropagation();
    open.value = false;
    return;
  }
  const all = lists();
  const column = all.findIndex((list) => list.contains(document.activeElement));
  const list = all[column];
  if (!list) return;
  const options = optionsIn(list);
  const at = options.findIndex((option) => option === document.activeElement);
  const row = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 }[event.key];
  const side = { ArrowRight: column + 1, ArrowLeft: column - 1 }[event.key];
  if (row === undefined && side === undefined) return;
  event.preventDefault();
  if (row !== undefined) options[Math.min(options.length - 1, Math.max(0, row))]?.focus();
  else if (side !== undefined && all[side]) startIn(all[side])?.focus();
}

function choose(column: PickerColumn, value: string) {
  if (column.locked) return;
  if (columns.length === 1) open.value = false;
  emit("select", column.id, value);
}
</script>

<template>
  <PopoverRoot v-model:open="open" modal>
    <PopoverTrigger as-child>
      <slot :open />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        data-camera-layer
        side="top"
        align="start"
        :side-offset="8"
        :collision-padding="8"
        :aria-label="label"
        class="z-50 w-max max-w-[min(40rem,calc(100vw-1rem))] rounded-lg bg-neutral-950 text-white scheme-dark shadow-xl ring-1 ring-white/20 outline-none"
        @open-auto-focus="onOpen"
        @keydown="onKey"
      >
        <div
          ref="panel"
          class="flex max-h-[min(20rem,var(--reka-popover-content-available-height,20rem))] flex-col"
        >
          <div class="flex min-h-0 divide-x divide-white/10">
            <div
              v-for="column in columns"
              :key="column.id"
              class="flex flex-1 flex-col sm:min-w-36"
            >
              <p
                class="flex shrink-0 items-center gap-1.5 px-3 pb-1.5 pt-2.5 text-sm font-medium whitespace-nowrap"
              >
                {{ column.label }}
                <span v-if="column.mark" class="flex" :title="column.mark.text">
                  <UIcon
                    :name="column.mark.icon"
                    :class="column.mark.color"
                    class="size-4"
                    aria-hidden="true"
                  />
                  <span class="sr-only">{{ column.mark.text }}</span>
                </span>
                <UTooltip
                  v-if="column.note"
                  :text="column.note"
                  :delay-duration="150"
                  :content="{ side: 'top' }"
                  :ui="{ content: 'z-60 max-w-64', text: 'whitespace-normal' }"
                >
                  <button
                    type="button"
                    :aria-label="`${column.label}: ${column.note}`"
                    class="flex rounded-full text-white/50 hover:text-white focus-visible:outline-2 focus-visible:outline-amber-300"
                  >
                    <UIcon name="i-lucide-info" class="size-3.5" aria-hidden="true" />
                  </button>
                </UTooltip>
              </p>
              <div
                v-if="column.editable"
                class="relative min-h-0 overflow-y-auto overscroll-contain p-1 pt-0 scrollbar-thin [@media(max-height:45rem)]:max-h-44"
                :class="column.pinned ? 'scroll-pt-9' : ''"
                role="listbox"
                :aria-label="column.label"
                :aria-describedby="column.locked ? helpId : undefined"
              >
                <button
                  v-for="(step, index) in column.steps"
                  :key="step.value"
                  type="button"
                  role="option"
                  :tabindex="index === start(column) ? 0 : -1"
                  :aria-selected="step.value === column.current"
                  :aria-disabled="column.locked ? true : undefined"
                  class="flex min-h-8 w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-300"
                  :class="[
                    column.pinned && index === 0
                      ? step.value === column.current
                        ? 'sticky top-0 z-10 bg-neutral-800 font-medium text-white'
                        : 'sticky top-0 z-10 bg-neutral-950 text-white/75'
                      : step.value === column.current
                        ? 'bg-white/15 font-medium text-white'
                        : 'text-white/75',
                    column.locked
                      ? 'cursor-default text-white/50'
                      : column.pinned && index === 0
                        ? 'cursor-pointer hover:bg-neutral-800 hover:text-white'
                        : 'cursor-pointer hover:bg-white/10 hover:text-white',
                  ]"
                  @click="choose(column, step.value)"
                >
                  {{ step.label }}
                  <UIcon
                    v-if="step.value === column.current"
                    name="i-lucide-check"
                    class="size-4 shrink-0"
                    aria-hidden="true"
                  />
                </button>
              </div>
              <p v-else class="px-3 pb-2.5 text-sm text-white/75">
                {{ column.value }}
                <span class="block text-white/60">Fixed in this mode</span>
              </p>
            </div>
          </div>
          <!-- The lists set the width of the panel, never this line -->
          <div v-if="lockedBecause" class="flex shrink-0 border-t border-white/10 px-3 py-2">
            <p :id="helpId" class="w-0 grow text-sm leading-5 text-white/75">{{ lockedBecause }}</p>
          </div>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
