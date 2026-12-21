<script lang="ts">
 import { onMount } from 'svelte';
 import { clock, type Entry, type Slot } from './client.ts';
 let { entry, firstStart, next, confirmed, failure, offline, capture, review, finish }: {
  entry:Entry; firstStart?:number; next?:Slot; confirmed?:Entry; failure?:string; offline:boolean;
  capture:(slot:Slot)=>void; review:(entry:Entry)=>void; finish:()=>void;
 } = $props();
 let waiting = $state(false), hint = $state('');
 let primary=$state<HTMLButtonElement>();
 onMount(() => primary?.focus());
 function requestReview() { if (!offline && !failure) { hint=''; waiting=true; } }
 $effect(() => {
  if (!waiting) return;
  if (offline || failure) { waiting=false; return; }
  if (confirmed) { waiting=false; review(confirmed); return; }
  const timer=setTimeout(() => { waiting=false; hint='还在同步，稍后在列表里复盘'; },10000);
  return () => clearTimeout(timer);
 });
 function key(e:KeyboardEvent) {
  if (e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key.toLowerCase()==='r') { e.preventDefault(); requestReview(); }
  else if (e.key==='Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); next ? capture(next) : finish(); }
 }
</script>
<svelte:window onkeydown={key}/>
<div class="stack"><strong>✓ 已记录「{entry.title}」</strong><span class="label">{clock(firstStart ?? entry.start_min)} – {firstStart !== undefined ? '次日 ' : ''}{clock(entry.start_min+entry.duration_min)} · {entry.happiness === null ? '未评分' : entry.happiness+' 分'}</span>
 {#if next}<button class="btn pink" bind:this={primary} onclick={() => next && capture(next)}>记下一段 · {clock(next.start)} 起</button>{/if}
 <button class="btn ghost" aria-keyshortcuts="R" disabled={offline || !!failure || waiting} onclick={requestReview}>{failure || (offline ? '联网后可复盘' : waiting ? '同步中…' : '接着复盘这一段')}</button>
 {#if firstStart !== undefined}<small>记录已按午夜拆分，接着复盘会打开次日的时间块。</small>{/if}
 {#if hint}<small role="status">{hint}</small>{/if}
 {#if next}<button class="btn ghost" onclick={finish}>完成</button>{:else}<button class="btn pink" bind:this={primary} onclick={finish}>完成</button>{/if}
</div>
<style>strong { overflow-wrap:anywhere; }</style>
