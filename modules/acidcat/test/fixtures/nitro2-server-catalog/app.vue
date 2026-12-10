<script setup lang="ts" vapor>
import { counterRead } from "#acid-cat";

const read = useCapability(counterRead);
</script>

<template>
  <main>
    <p data-testid="read-status">{{ read.status.value }}</p>
    <p data-testid="read-count">{{ read.value.value?.count ?? 0 }}</p>
    <p data-testid="read-cookie">{{ read.value.value?.cookie ?? "" }}</p>
  </main>
</template>
