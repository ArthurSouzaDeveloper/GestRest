import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Gera o dist/sw.js a partir de sw.template.js, carimbado com a identidade do build
 * (roda no fim do `npm run build`).
 *
 * Antes o sw.js ficava em public/ e era copiado sem passar pelo bundle, então saía byte a
 * byte igual em todo deploy: o navegador olhava, via o mesmo arquivo e mantinha o service
 * worker e o cache antigos — o app instalado ficava preso num build velho. Foi o que
 * segurou o painel do dono numa versão sem a senha do Financeiro (dez/2026). Com
 * __BUILD_ID__ trocado pelo hash dos arquivos gerados, cada build muda o sw.js, o
 * navegador instala o novo e a página se recarrega sozinha (ver src/main.tsx).
 *
 * O arquivo é escrito aqui, e não deixado em public/, porque o Vite copia a pasta public/
 * por fora do bundle e essa cópia chegava DEPOIS deste passo, desfazendo o carimbo.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const id = createHash('sha256')
  .update(readdirSync(resolve(dist, 'assets')).sort().join('\n'))
  .digest('hex')
  .slice(0, 12);

const source = readFileSync(resolve(root, 'sw.template.js'), 'utf8');
if (!source.includes('__BUILD_ID__')) throw new Error('sw.template.js não tem __BUILD_ID__ para carimbar');
writeFileSync(resolve(dist, 'sw.js'), source.replaceAll('__BUILD_ID__', id));
console.log(`sw.js carimbado com o build ${id}`);
