<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, errorText } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';

	let password = $state('');
	let err = $state('');
	let busy = $state(false);

	async function submit() {
		if (!password || busy) return;
		busy = true;
		err = '';
		try {
			await api.login(password);
			await goto('/');
		} catch (e) {
			err = errorText(e);
		} finally {
			busy = false;
		}
	}

	// 到登录页说明会话失效：清掉上一次的本地数据，避免串号
	$effect(() => {
		if (store.pending === 0) store.reset();
	});
</script>

<svelte:head><title>登录 · Candy</title></svelte:head>

<div class="wrap">
	<div class="card box">
		<div class="logo">Candy</div>
		<div class="label">输入密码进入你的待办</div>
		<div class="field">
			<input type="password" data-testid="password" placeholder="密码" bind:value={password} onkeydown={(e) => e.key === 'Enter' && submit()} autocomplete="current-password" />
		</div>
		{#if err}<div class="notice warn">{err}</div>{/if}
		<button class="btn pink block" data-testid="login-submit" disabled={!password || busy} onclick={submit}>{busy ? '登录中…' : '登录'}</button>
	</div>
</div>

<style>
	.wrap { min-height: 100dvh; display: grid; place-items: center; padding: 20px; }
	.box { width: 100%; max-width: 380px; display: flex; flex-direction: column; gap: 16px; }
	.logo { font-size: 32px; font-weight: 600; letter-spacing: -0.02em; color: var(--pink-ink); }
</style>
