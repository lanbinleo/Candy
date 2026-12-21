<script lang="ts">
 import { type Entry, type Tag } from './client.ts';
 let {entry,tags}:{entry:Entry;tags:Tag[]}=$props();
 const others=$derived(entry.people.filter(id => !tags.some(t => t.id === id && t.self)).length);
 const meaning=$derived(entry.meaning && {high:'高意义',neutral:'中性',negative:'消耗'}[entry.meaning]);
 const place=$derived(tags.find(t => t.id===entry.location)?.name);
</script>
{#if meaning}<span aria-label={meaning} title={meaning}><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill={entry.meaning==='negative'?'var(--danger)':entry.meaning==='high'?'var(--pink-ink)':'var(--muted)'}/></svg><em>{meaning}</em></span>{/if}
{#if entry.people.length}<span aria-label={others ? others+' 人':'独处'}><svg viewBox="0 0 16 16"><circle cx="8" cy="5" r="3"/><path d="M2 14c0-6 12-6 12 0"/></svg>{#if others}{others}{:else}<em>独处</em>{/if}</span>{/if}
{#if place}<span title={place} aria-label={place}><svg viewBox="0 0 16 16"><path d="M8 15S2 9 2 6a6 6 0 1 1 12 0c0 3-6 9-6 9Z"/><circle cx="8" cy="6" r="2"/></svg><em>{place}</em></span>{/if}
{#if entry.note}<span aria-label="有备注" title="有备注"><svg viewBox="0 0 16 16"><path d="m2 14 1-4 8-8 3 3-8 8Z"/></svg></span>{/if}
<style>span{display:inline-flex;align-items:center;gap:2px;max-width:100%;vertical-align:middle;margin-left:4px}svg{width:12px;height:12px;stroke:currentColor;fill:none;flex:none}em{font-style:normal;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:10ch}@media(max-width:380px){em{display:none}}</style>
