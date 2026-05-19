<script setup lang="ts">
import type { Field } from "@/core/tools/Schema";

const { value, type, readonly } = defineProps<{
  value: any;
  type: Field
  readonly?: boolean;
}>();

const emit = defineEmits<{
  'update:value': [value: any]
}>();

const updateValue = (val: any) => {
  emit("update:value", val);

};
</script>

<template>
  <div class="w-full">
    <UFormField :label="undefined">
      <UInput v-if="['string', 'image', 'json', 'array', 'object'].includes(type.type)" :model-value="value"
        :disabled="readonly" size="xs" color="neutral" @update:model-value="updateValue" />
      <UInput v-else-if="type.type === 'number'" :model-value="value" :disabled="readonly" type="number" :min="type.min"
        :max="type.max" :step="type.step" size="xs" color="neutral"
        @update:model-value="(v) => updateValue(Number(v))" />
      <UCheckbox v-else-if="type.type === 'boolean'" :model-value="!!value" :disabled="readonly"
        @update:model-value="updateValue" />
      <USelect v-else-if="type.type === 'enum'" :model-value="value" :disabled="readonly" :items="type.options"
        size="xs" color="neutral" @update:model-value="updateValue" />
    </UFormField>
  </div>
</template>