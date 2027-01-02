<script lang="ts">
	import { page } from '$app/state';
	import { api, errorText } from '#lib/api.ts';
	const token = $derived(page.url.hash.slice(1));
	let username = $state('');

	let password = $state('');
	let err = $state('');
	let busy = $state(false);

	async function submit() {
		if (!password || busy) return;
		busy = true;
		err = '';
		try {
			if (token) await api.register(username.trim(), password, token);
			else await api.login(password,username);
			location.replace('/');
		} catch (e) {
			err = errorText(e);
		} finally {
			busy = false;
		}
	}

</script>

<svelte:head><title>登录 · Candy</title></svelte:head>

<div class="wrap">
	<div class="card box">
		<div class="logo">Candy</div>
		<div class="label">{token ? '欢迎加入 Candy，设置你的账号' : '登录你的待办清单'}</div>
		<div class="field">
			<input aria-label="用户名" data-testid="username" placeholder={token?'用户名':'用户名（原账号可留空）'} bind:value={username} autocomplete="username" />
		</div>
		<div class="field">
			<input type="password" data-testid="password" placeholder={token?'至少 8 位密码':'密码'} bind:value={password} onkeydown={(e) => e.key === 'Enter' && submit()} autocomplete={token?'new-password':'current-password'} />
		</div>
		{#if err}<div class="notice warn">{err}</div>{/if}
		<button class="btn pink block" data-testid="login-submit" disabled={!password || busy || (!!token && (!username.trim() || password.length < 8))} onclick={submit}>{busy ? '请稍候…' : token?'接受邀请':'登录'}</button>
	</div>
</div>

<style>
	.wrap { min-height: 100dvh; display: grid; place-items: center; padding: 20px; }
	.box { width: 100%; max-width: 380px; display: flex; flex-direction: column; gap: 16px; }
	.logo { font-size: 32px; font-weight: 600; letter-spacing: -0.02em; color: var(--pink-ink); }
</style>
