<script lang="ts">
	import { onMount } from 'svelte';
	import { req, errorText } from '#lib/api.ts';
	import FeatureChoices from '#lib/FeatureChoices.svelte';
	import { account, all, type Feature } from '#lib/account.svelte.ts';
	type Member = {id:string; username:string; disabled:boolean; quota:number|null; used:number; sessions:number; allowed:Feature[]};
	type Overview = {members:Member[]; invites:{id:string;expires:string}[]; model:string; configured:boolean; customKey:boolean};
	let admin=$state<Overview>();
	let simple=$state(true);
	let allowed=$state([...all]);
	let link=$state('');
	let inviteId=$state('');
	let key=$state('');
	let clearKey=$state(false);
	let busy=$state(false);
	let error=$state('');
	let message=$state('');
	let reset=$state<Record<string,string>>({});
	async function refresh() {
		admin=await req<Overview>('GET','/admin');
	}
	async function run(action:()=>Promise<void>,success='') {
		if(busy) return;
		error=message='';
		busy=true;
		try { await action(); await refresh(); message=success; }
		catch(e){ error=errorText(e); }
		finally { busy=false; }
	}
	function invite() {
		void run(async()=>{
			const result=await req<{id:string;token:string}>('POST','/admin/invites',{simple,allowed});
			inviteId=result.id;
			link=location.origin+'/login#'+result.token;
		});
	}
	function change(user:Member,patch:Record<string,unknown>,notice:string) {
		if(notice && !confirm(notice)) return;
		void run(async()=>{
			await req('PATCH','/admin/users/'+user.id,patch);
			reset[user.id]='';
			if(user.id===account.id && patch.revoke) location.replace('/login');
		},'已更新 '+user.username);
	}
	async function copy(){
		try { await navigator.clipboard.writeText(link); message='邀请链接已复制'; }
		catch {error='请选中链接手动复制';}
	}
	onMount(()=>{ if(account.admin) void run(async()=>{}); });
</script>

<div class="stack page admin">
	<a href="/settings" class="back">‹ 返回设置</a>
	<header><h1 class="h1">管理中心</h1></header>
	{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
	{#if message}<div class="notice ok" role="status">{message}</div>{/if}
	{#if admin}
		<div class="metrics">
			<div><b>{admin.members.length}</b>用户</div>
			<div><b>{admin.members.reduce((n,m)=>n+m.used,0)}</b>今日 AI 请求</div>
			<div><b>{admin.configured?'已配置':'待配置'}</b>AI 服务</div>
		</div>
		<section class="card stack">
			<div class="row wrap-row">
				<h2 class="h2">邀请新用户</h2><span class="spacer"></span>
				<div class="seg">
					<button aria-pressed={simple} onclick={()=>simple=true}>简洁</button>
					<button aria-pressed={!simple} onclick={()=>simple=false}>完整</button>
				</div>
			</div>
			<p>预设决定首次打开的样子。以下是对方可以自行开启的功能，清单始终可用。</p>
			<FeatureChoices bind:chosen={allowed}/>
			<div class="row wrap-row">
				<button class="btn pink" disabled={busy} onclick={invite}>生成邀请链接</button>
				<p>7 天有效，仅可使用一次</p>
			</div>
			{#if link}
				<label class="field">请现在复制并私下发送，离开后不再显示
					<input readonly value={link} onfocus={e=>e.currentTarget.select()}/>
				</label>
				<button class="btn" onclick={copy}>复制链接</button>
			{/if}
			{#each admin.invites as invitation}
				<div class="row wrap-row">
					<span>邀请 {invitation.id.slice(0,6)} · {new Date(invitation.expires).toLocaleDateString()} 到期</span>
					<span class="spacer"></span>
					<button class="btn ghost sm" disabled={busy} onclick={()=>run(async()=>{
						await req('DELETE','/admin/invites/'+invitation.id);
						if(invitation.id===inviteId) link='';
					},'邀请已撤销')}>撤销邀请</button>
				</div>
			{/each}
		</section>
		<section class="card stack">
			<h2 class="h2">用户与配额</h2>
			<p>按业务时区每日重置。转写、模型与联网请求分别计数，一次对话可能发出多个请求。</p>
			{#each admin.members as user (user.id)}
				<details>
					<summary>
						<strong>{user.username}</strong> {user.id===account.id?'· 管理员':user.disabled?'· 已停用':''}
						<span>{user.sessions} 个会话 · 今日 {user.used} / {user.quota??'不限'}</span>
					</summary>
					<div class="stack">
						{#if user.id!==account.id}<FeatureChoices bind:chosen={user.allowed}/>{/if}
						<label class="field">每日 AI 请求上限
							<input type="number" min="0" max="1000000" placeholder="留空不限" bind:value={user.quota}/>
						</label>
						<div class="row wrap-row">
							<button class="btn sm" disabled={busy} onclick={()=>change(user,
								{quota:user.quota??null,...(user.id===account.id?{}:{allowed:user.allowed})},'')}>保存权限与配额</button>
							<button class="btn ghost sm" disabled={busy} onclick={()=>change(user,{revoke:true},'让此账号所有设备重新登录？')}>撤销会话</button>
							{#if user.id!==account.id}
								<button class="btn ghost sm" disabled={busy} onclick={()=>change(user,{disabled:!user.disabled},user.disabled?'':'将停用该用户并撤销全部会话，保留用户数据。继续吗？')}>{user.disabled?'恢复账号':'停用账号'}</button>
							{/if}
						</div>
						{#if user.id!==account.id}
							<label class="field">重置密码
								<input type="password" autocomplete="new-password" placeholder="至少 8 位" bind:value={reset[user.id]}/>
							</label>
							<button class="btn ghost sm" disabled={busy || (reset[user.id]?.length??0)<8} onclick={()=>change(user,{password:reset[user.id]},'重置后需要在所有设备上重新登录。确认重置？')}>重置密码并登出设备</button>
						{/if}
					</div>
				</details>
			{/each}
		</section>
		<section class="card stack">
			<h2 class="h2">AI 服务</h2>
			<p>站点在线 · DeepSeek · {admin.customKey?'已设置独立密钥':'使用服务器环境配置'}</p>
			<label class="field">模型<input placeholder="deepseek-flash" bind:value={admin.model}/></label>
			<label class="field">更新 API 密钥<input type="password" disabled={clearKey} autocomplete="new-password" bind:value={key} placeholder="留空保留原配置"/></label>
			{#if admin.customKey}<label><input type="checkbox" bind:checked={clearKey}/> 移除独立密钥，恢复环境配置</label>{/if}
			<p>密钥保存在服务器数据库中，请保护好备份。管理页面不会回显已保存的密钥。</p>
			<button class="btn" disabled={busy} onclick={()=>run(async()=>{
				await req('PATCH','/admin/provider',{model:admin?.model,key:clearKey?'':key.trim()||undefined});
				key='';clearKey=false;
			},'已保存 AI 配置')}>保存 AI 配置</button>
		</section>
	{:else if busy}<p>正在获取管理信息…</p>{/if}
</div>
<style>
	.admin {max-width:760px;margin:auto;overflow-wrap:anywhere}
	h2,p {margin:0}
	.back {width:fit-content;padding-block:8px}
	p,summary span {font-size:14px;line-height:1.6;color:color-mix(in srgb,var(--ink) 72%,var(--card))}
	.metrics {display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
	.metrics div {display:grid;gap:6px;padding:clamp(10px,2vw,20px);font-size:13px;background:var(--card);border-radius:var(--r-md)}
	.metrics b {font-size:clamp(18px,4vw,25px)}
	details {border-top:1px solid var(--line)}
	summary {cursor:pointer;padding:14px 0}
	summary span {display:block;margin-left:18px}
	.notice {position:sticky;top:10px;z-index:2}
</style>
