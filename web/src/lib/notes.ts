import MarkdownIt from 'markdown-it';
import {
	schema as common,
	defaultMarkdownParser,
	defaultMarkdownSerializer,
	MarkdownParser,
	MarkdownSerializer
} from 'prosemirror-markdown';
import { DOMSerializer, Schema } from 'prosemirror-model';
import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { history, undo, redo } from 'prosemirror-history';
import { baseKeymap, toggleMark } from 'prosemirror-commands';
import {
	inputRules,
	InputRule,
	wrappingInputRule,
	textblockTypeInputRule,
	undoInputRule
} from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import 'prosemirror-view/style/prosemirror.css';

const schema = new Schema({
	nodes: common.spec.nodes.remove('image').remove('heading').remove('horizontal_rule'),
	marks: common.spec.marks
		.update('link', {
			...common.spec.marks.get('link'),
			parseDOM: [
				{
					tag: 'a[href]',
					getAttrs: (el) => {
						const href = el.getAttribute('href')!;
						return safeLink(href) ? { href } : false;
					}
				}
			],
			toDOM: (mark) => ['a', { href: mark.attrs.href, rel: 'noopener noreferrer', target: '_blank' }, 0]
		})
		.addToEnd('strike', { parseDOM: [{ tag: 'del' }, { tag: 's' }], toDOM: () => ['del', 0] })
});
export const safeLink = (url: string) => /^https?:\/\/[^\s]+$/i.test(url);
const md = new MarkdownIt('commonmark', { html: false })
	.disable(['heading', 'lheading', 'hr', 'image'])
	.enable('strikethrough');
md.validateLink = safeLink;
const { heading, hr, image, ...tokens } = defaultMarkdownParser.tokens;
const parser = new MarkdownParser(schema, md, {
	...tokens,
	s: { mark: 'strike' },
	softbreak: { node: 'hard_break' }
});
const serializer = new MarkdownSerializer(defaultMarkdownSerializer.nodes, {
	...defaultMarkdownSerializer.marks,
	strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true }
});
export function preview(host: HTMLElement, value: string) {
	function update(text: string) {
		host.replaceChildren(DOMSerializer.fromSchema(schema).serializeFragment(parser.parse(text).content));
	}
	update(value);
	return { update };
}

function markRule(pattern: RegExp, name: string) {
	return new InputRule(pattern, (state, match, start, end) => {
		const text = match[1]!;
		const tr = state.tr.insertText(text, start, end);
		const mark = schema.marks[name]!.create(name === 'link' ? { href: match[2] } : undefined);
		return tr.addMark(start, start + text.length, mark).removeStoredMark(mark);
	});
}
const nodes = schema.nodes;
function rules() {
	return inputRules({
		rules: [
			wrappingInputRule(/^\s*([-+*])\s$/, nodes.bullet_list!),
			wrappingInputRule(/^(\d+)\.\s$/, nodes.ordered_list!, (m) => ({ order: Number(m[1]) })),
			wrappingInputRule(/^>\s$/, nodes.blockquote!),
			textblockTypeInputRule(/^\x60{3}$/, nodes.code_block!),
			markRule(/\*\*([^*]+)\*\*$/, 'strong'),
			markRule(/(?<!\*)\*([^*]+)\*$/, 'em'),
			markRule(/~~([^~]+)~~$/, 'strike'),
			markRule(/\x60([^\x60]+)\x60$/, 'code'),
			markRule(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/i, 'link')
		]
	});
}

export function format(view: EditorView, name: string, href?: string) {
	toggleMark(schema.marks[name]!, href ? { href } : undefined)(view.state, view.dispatch);
	view.focus();
}

export function mountNote(
	host: HTMLElement,
	text: string,
	update: (text: string) => void,
	exit: () => void,
	link: () => void,
	selection: (view: EditorView) => void,
	limit: () => void
) {
	const leave: Command = () => {
		exit();
		return true;
	};
	const item = nodes.list_item!;
	const state = EditorState.create({
		doc: parser.parse(text),
		plugins: [
			history(),
			rules(),
			keymap({
				'Shift-Enter': leave,
				'Mod-Enter': leave,
				Escape: leave,
				'Mod-b': toggleMark(schema.marks.strong!),
				'Mod-i': toggleMark(schema.marks.em!),
				'Mod-k': () => {
					link();
					return true;
				},
				'Mod-Shift-s': toggleMark(schema.marks.strike!),
				'Mod-z': undo,
				'Mod-Shift-z': redo,
				'Mod-y': redo,
				Tab: sinkListItem(item),
				'Shift-Tab': liftListItem(item),
				Enter: splitListItem(item),
				Backspace: undoInputRule
			}),
			keymap(baseKeymap)
		]
	});
	const view = new EditorView(host, {
		state: state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc))),
		handleDOMEvents: {
			keydown: (v, e) => {
				if (!v.composing && !e.isComposing && e.key === 'Enter' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
					e.preventDefault();
					e.stopPropagation();
					exit();
					return true;
				}
				return false;
			}
		},
		attributes: { role: 'textbox', 'aria-label': '备注', 'aria-multiline': 'true' },
		dispatchTransaction(this: EditorView, tr) {
			const next = this.state.apply(tr);
			if (tr.docChanged) {
				const value = next.doc.textContent.trim() ? serializer.serialize(next.doc, { tightLists: true }) : '';
				if (value.length > 5000) {
					limit();
					return;
				}
				update(value);
			}
			this.updateState(next);
			selection(this);
		}
	});
	view.focus();
	return view;
}
