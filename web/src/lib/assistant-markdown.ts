function escapeHtml(value:string) {
	return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
}

function inline(value:string) {
	let text=escapeHtml(value);
	text=text.replace(/`([^`]+)`/g,'<code>$1</code>');
	text=text.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
	text=text.replace(/\*([^*]+)\*/g,'<em>$1</em>');
	text=text.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
	return text;
}

// 首尾竖线可省略，转义的竖线属于单元格内容。
function cells(line: string) {
	const parts = line.trim().split(/(?<!\\)\|/);
	if (parts.length < 2) return [];
	if (!parts[0]) parts.shift();
	if (!parts.at(-1)) parts.pop();
	return parts.map(part => part.trim().replaceAll('\\|', '|'));
}

function tableAt(lines: string[], start: number) {
	const separators = cells(lines[start + 1] ?? '');
	if (!separators.length || !separators.every(cell => /^:?-+:?$/.test(cell))) return;
	const headers = cells(lines[start]);
	if (headers.length !== separators.length) return;
	const align = separators.map(cell => cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : 'left');
	const row = (values: string[], tag: 'th' | 'td') => '<tr>' + align.map((side, i) =>
		`<${tag} class="${side}">${inline(values[i] ?? '')}</${tag}>`
	).join('') + '</tr>';
	let end = start + 2;
	const body: string[] = [];
	while (end < lines.length) {
		const values = cells(lines[end]);
		if (!values.length) break;
		body.push(row(values, 'td'));
		end++;
	}
	return {
		end,
		html: `<div class="table-scroll"><table><thead>${row(headers, 'th')}</thead><tbody>${body.join('')}</tbody></table></div>`
	};
}

/** Small safe Markdown subset tuned for compact Chinese chat messages. */
export function renderAssistantMarkdown(source:string) {
	const lines=source.replaceAll('\r\n','\n').split('\n');
	const out:string[]=[];let list=false;let paragraph:string[]=[];
	const closeList=()=>{if(list){out.push('</ul>');list=false;}};
	const flush=()=>{if(paragraph.length){out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);paragraph=[];}};
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const table = line.includes('|') && tableAt(lines, i);
		if (table) {
			flush();
			closeList();
			out.push(table.html);
			i = table.end - 1;
			continue;
		}
		const heading=/^(#{1,3})\s+(.+)$/.exec(line);
		const bullet=/^\s*[-*+]\s+(.+)$/.exec(line);
		const numbered=/^\s*\d+[.)]\s+(.+)$/.exec(line);
		if(heading){flush();closeList();const n=heading[1].length;out.push(`<h${n}>${inline(heading[2])}</h${n}>`);continue;}
		if(bullet||numbered){flush();if(!list){out.push('<ul>');list=true;}out.push(`<li>${inline((bullet??numbered)![1])}</li>`);continue;}
		if(!line.trim()){flush();closeList();continue;}
		closeList();paragraph.push(line);
	}
	flush();closeList();
	return out.join('');
}
