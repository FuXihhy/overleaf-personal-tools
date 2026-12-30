import type { ProjectIndex } from '../core/types';
import { translateRuntimeText, type Locale } from '../i18n';
import { hasQtyConflict, PACKAGE_CATALOG, packageNames } from '../packages';

type Diagnostics = { diagnostics: string[]; unresolvedCommands?: string[] };
const bare = (name: string) => name.replace(/^\\/, '');

/** Match missing commands to actual project definitions before suggesting a
 * package. A catalog match is a hint, not proof of a missing dependency. */
export function attachFormulaDiagnostics(body: HTMLElement, result: Diagnostics,
    preview: ProjectIndex, project: ProjectIndex, locale: Locale) {
  const zh = locale === 'zh';
  const commands = result.unresolvedCommands ?? [];
  if (!commands.length) {
    body.title = result.diagnostics.slice(0, 3).map(item => translateRuntimeText(item, locale)).join('\n').slice(0, 800);
    return;
  }
  const sources = (index: ProjectIndex) => new Map(index.macros.map(macro => [bare(macro.name), macro.source]));
  const active = sources(preview);
  const indexed = preview === project ? active : sources(project);
  const loaded = packageNames(project);
  const enabled = preview === project ? loaded : packageNames(preview);
  const messages = new Map<number, string>();
  function explain(index: number) {
    const name = commands[index];
    if (!name) return '';
    const known = messages.get(index);
    if (known) return known;
    const command = '\\' + name.slice(0, 96);
    const macro = active.get(name);
    const source = indexed.get(name);
    let hint: string;
    if (name === 'qty' && hasQtyConflict(preview)) {
      hint = zh ? 'physics 和 siunitx 都提供该命令。请在预览来源中选择其一。'
        : 'Both physics and siunitx define this command. Choose one in Preview sources.';
    } else if (macro) {
      hint = zh ? '定义在 ' + macro + '，MathJax 暂不支持该定义。请尝试 TeX 预览。'
        : 'MathJax cannot render the definition in ' + macro + '. Try the TeX preview engine.';
    } else if (source) {
      hint = zh ? '预览未加载 ' + source + ' 中的定义。请在 LaTeX Tools 的预览来源中检查该文件。'
        : 'The definition in ' + source + ' is inactive. Check Preview sources in LaTeX Tools.';
    } else {
      const packages = Object.entries(PACKAGE_CATALOG).filter(([, entries]) => entries.some(c => c.name === name)).map(([pkg]) => pkg);
      const provider = packages.find(pkg => loaded.has(pkg));
      if (provider && !enabled.has(provider)) {
        hint = zh ? '预览未加载宏包 ' + provider + '。请检查 LaTeX Tools 中的预览来源。'
          : 'The ' + provider + ' package is inactive. Check Preview sources in LaTeX Tools.';
      } else if (packages.length && !provider) {
        hint = zh ? '请检查是否已加载提供此命令的宏包，例如 ' + packages.join('、') + '。'
          : 'Check that a package defining this command is loaded, such as ' + packages.join(' or ') + '.';
      } else {
        hint = zh ? '当前预览无法识别此命令。请检查拼写，或在 LaTeX Tools 中重新读取命令与宏包。'
          : 'Unrecognized in this preview. Check spelling or reload commands and packages in LaTeX Tools.';
      }
    }
    const message = command + ' · ' + hint;
    messages.set(index, message);
    return message;
  }

  for (const group of body.querySelectorAll<SVGGElement>('svg g[data-opt-missing]')) {
    const message = explain(Number(group.dataset.optMissing));
    if (!message) continue;
    const title = body.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = message;
    group.prepend(title);
  }
  const syntax = result.diagnostics.filter(item => !item.startsWith('未识别或暂不支持的命令：'));
  body.title = [...syntax.slice(0, 2).map(item => translateRuntimeText(item, locale)),
    ...commands.slice(0, 3).map((_, index) => explain(index))].join('\n').slice(0, 800);
}
