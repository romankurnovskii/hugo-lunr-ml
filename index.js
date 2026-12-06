import fs from 'node:fs';
import path from 'node:path';
import {glob} from 'glob';
import matter from 'gray-matter';
import lunr from 'lunr';
import lunrAr from 'lunr-languages/lunr.ar.js';
import lunrDa from 'lunr-languages/lunr.da.js';
import lunrDe from 'lunr-languages/lunr.de.js';
import lunrEl from 'lunr-languages/lunr.el.js';
import lunrEs from 'lunr-languages/lunr.es.js';
import lunrFi from 'lunr-languages/lunr.fi.js';
import lunrFr from 'lunr-languages/lunr.fr.js';
import lunrHe from 'lunr-languages/lunr.he.js';
import lunrHi from 'lunr-languages/lunr.hi.js';
import lunrHu from 'lunr-languages/lunr.hu.js';
import lunrHy from 'lunr-languages/lunr.hy.js';
import lunrIt from 'lunr-languages/lunr.it.js';
import lunrJa from 'lunr-languages/lunr.ja.js';
import lunrKn from 'lunr-languages/lunr.kn.js';
import lunrKo from 'lunr-languages/lunr.ko.js';
import lunrMulti from 'lunr-languages/lunr.multi.js';
import lunrNl from 'lunr-languages/lunr.nl.js';
import lunrNo from 'lunr-languages/lunr.no.js';
import lunrPt from 'lunr-languages/lunr.pt.js';
import lunrRo from 'lunr-languages/lunr.ro.js';
import lunrRu from 'lunr-languages/lunr.ru.js';
import lunrStemmerSupport from 'lunr-languages/lunr.stemmer.support.js';
import lunrSv from 'lunr-languages/lunr.sv.js';
import lunrTa from 'lunr-languages/lunr.ta.js';
import lunrTe from 'lunr-languages/lunr.te.js';
import lunrTh from 'lunr-languages/lunr.th.js';
import lunrTr from 'lunr-languages/lunr.tr.js';
import lunrVi from 'lunr-languages/lunr.vi.js';
import lunrZh from 'lunr-languages/lunr.zh.js';
import tinyseg from 'lunr-languages/tinyseg.js';
import wordcut from 'lunr-languages/wordcut.js';
import removeMd from 'remove-markdown';
import {stripHtml} from 'string-strip-html';
import {createFolders, getSystemLang} from './utils.js';

lunrStemmerSupport(lunr);
lunr.wordcut = wordcut;
tinyseg(lunr);
lunrMulti(lunr);
lunrAr(lunr);
lunrDa(lunr);
lunrDe(lunr);
lunrEl(lunr);
lunrEs(lunr);
lunrFi(lunr);
lunrFr(lunr);
lunrHe(lunr);
lunrHi(lunr);
lunrHu(lunr);
lunrHy(lunr);
lunrIt(lunr);
lunrJa(lunr);
lunrKn(lunr);
lunrKo(lunr);
lunrNl(lunr);
lunrNo(lunr);
lunrPt(lunr);
lunrRo(lunr);
lunrRu(lunr);
lunrSv(lunr);
lunrTa(lunr);
lunrTe(lunr);
lunrTh(lunr);
lunrTr(lunr);
lunrVi(lunr);
lunrZh(lunr);

const DEFAULT_LANGUAGE = 'ru';
const CONTENT_PATH = 'content/**';
const OUTPUT_INDEX_FILE = 'static/search/index.json';
const OUTPUT_LUNR_INDEX_FILE = 'static/search/lunr-index.json';

// Deterministic, locale-independent path ordering. Glob's traversal order is an
// implementation detail (it differs between glob major versions and file
// systems), so index output must never depend on it.
const byPathAscending = (a, b) => {
	if (a === b) return 0;
	return a < b ? -1 : 1;
};

class HugoIndexer {
	constructor(options = {}) {
		this.defaultLanguage = options.defaultLanguage || getSystemLang();
		this.input = options.input || CONTENT_PATH;
		this.output = options.output || OUTPUT_INDEX_FILE;
		this.outputLunr = options.outputLunr || OUTPUT_LUNR_INDEX_FILE;
		this.baseDir = path.dirname(this.input);
		this.extensions = ['.md', '.html', '.mdx'];

		this.indexData = {}; // Result index
		this.indexData[this.defaultLanguage] = [];
	}

	parseContent(directoryPath) {
		const files = glob.sync(directoryPath).sort(byPathAscending);
		for (const file of files) {
			const stats = fs.lstatSync(file);
			if (stats.isFile()) {
				this.parseFile(file);
			}
		}
	}

	parseFile(filePath) {
		const extension = path.extname(filePath);

		if (!this.extensions.includes(extension)) {
			// Not .md, .html or .mdx
			return;
		}

		let postMeta = {};
		let postContent = '';

		if (extension === '.mdx') {
			const fileContent = fs.readFileSync(filePath, 'utf8');
			// Try to extract metadata from export const metadata = { ... }
			const metadataMatch = fileContent.match(
				/export\s+const\s+metadata\s*=\s*(\{.*?\});/sv,
			);
			if (metadataMatch) {
				try {
					// Evaluate metadata object safely
					// eslint-disable-next-line no-new-func -- Safe evaluation of metadata object
					const parseMetadata = new Function(`return ${metadataMatch[1]}`);
					postMeta = parseMetadata();
				} catch (error) {
					console.error('Error parsing metadata from MDX file:', filePath, error);
				}
			}

			// Remove metadata from content
			postContent = fileContent
				.replace(/export\s+const\s+metadata\s*=\s*(\{.*?\});/sv, '')
				.trim();
		} else {
			const meta = matter.read(filePath);
			postMeta = meta.data;
			postContent = meta.content;
		}

		let plainText = '';
		if (extension === '.md' || extension === '.mdx') {
			plainText = removeMd(postContent);
		} else if (extension === '.html') {
			plainText = stripHtml(postContent);
		} else {
			console.log(`Skipped file: ${filePath}`);
		}

		let tags = [];

		if (postMeta.tags) {
			tags = postMeta.tags;
		}

		let [lang, uri] = this._getPostUrl(filePath, postMeta);

		const item = {
			uri,
			title: postMeta.title,
			description: postMeta.description,
			content: plainText,
			tags,
		};

		if (lang) {
			item.lang = lang;
		} else {
			lang = this.defaultLanguage;
		}

		const indexPosts = this.indexData[lang] || [];
		indexPosts.push(item);
		this.indexData[lang] = indexPosts;
	}

	_getPostUrl(filePath, postMeta) {
		let uri = `/${filePath.slice(0, Math.max(0, filePath.lastIndexOf('.')))}`; // Remove extension .md || .html
		uri = uri.replace(`${this.baseDir}/`, '');

		let lang = path.extname(uri);

		if (lang) {
			// Remove lang extension [.en] etc
			lang = lang.replace('.', '');
			uri = uri.slice(0, Math.max(0, uri.lastIndexOf('.')));
		}

		if (uri.endsWith('/index')) {
			uri = uri.slice(0, -5);
		}

		if (postMeta.slug !== undefined) {
			uri = path.dirname(uri) + postMeta.slug;
		}

		if (postMeta.url !== undefined) {
			uri = postMeta.url;
		}

		return [lang, uri];
	}

	_setDefaultLanguage(lang) {
		this.defaultLanguage = lang;
	}

	_setInput(directoryPath) {
		this.input = directoryPath;
	}

	_setOutput(filePath) {
		this.output = filePath;
	}

	_getLanguages() {
		// Get list of language codes from created index
		return Object.keys(this.indexData);
	}

	async createIndex() {
		console.log(
			`Arguments: input: ${this.input}, output: ${this.output}, defaultLanguage: ${this.defaultLanguage}`,
		);

		createFolders(this.output);
		this.parseContent(this.input);

		try {
			await fs.promises.writeFile(this.output, JSON.stringify(this.indexData, null, 4), {
				flag: 'w+',
			});
			console.info(`Saved json data: ${this.output}`);
			await this.saveLunrIndex();
		} catch (error) {
			console.error('Error writing index file:', error);
		}
	}

	async saveLunrIndex() {
		const contentMap = {};
		const languages = this._getLanguages();

		function createLunrIndex(lang, documents) {
			contentMap[lang] ||= {};
			const index = lunr(function () {
				if (languages.length > 1) {
					this.use(lunr.multiLanguage(...languages));
				}

				this.ref('uri');
				this.field('title');
				this.field('content');
				this.field('description');

				for (const document of documents) {
					this.add(document);
					contentMap[lang][document.uri] = document.title;
				}
			});
			return index;
		}

		const lunrIndex = {};
		console.log('Languages in Index:', languages);

		for (const lang of languages) {
			let index = {};
			try {
				index = createLunrIndex(lang, this.indexData[lang]);
			} catch {
				console.error(`Error creating lunr index for language: ${lang}`);
			}

			lunrIndex[lang] = index;
		}

		lunrIndex.contentMap = contentMap;
		const serializedIndex = JSON.stringify(lunrIndex);

		try {
			await fs.promises.writeFile(this.outputLunr, serializedIndex, {flag: 'w+'});
			console.info(`Saved lunr index data: ${this.outputLunr}`);
		} catch (error) {
			console.error('Error writing lunr index file:', error);
		}
	}
}

export {
	CONTENT_PATH,
	DEFAULT_LANGUAGE,
	HugoIndexer,
	OUTPUT_INDEX_FILE,
	OUTPUT_LUNR_INDEX_FILE,
};
