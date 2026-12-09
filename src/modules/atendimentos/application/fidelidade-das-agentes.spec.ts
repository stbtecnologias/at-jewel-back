import { FerramentasGestaoService } from './ferramentas-gestao.service';
import { FerramentasVendedoraService } from './ferramentas-vendedora.service';

const SEM_FOTOS = {
  buscar: async () => ({ fotos: [], tinhamUrl: 0, cortadas: 0 }),
} as never;

/**
 * OS CLIENTES OURO PELAS DUAS AGENTES — 09/10/2026.
 *
 * ==========================================================================
 * O QUE ESTE ARQUIVO PROTEGE.
 *
 * 1. O ESCOPO É ESCRITO, NUNCA DERIVADO DE AUSÊNCIA. A vendedora recebe
 *    `{ tipo: 'CARTEIRA' }`; só a gestão pode escrever `{ tipo: 'LOJA' }`. Se
 *    um dia alguém "simplificar" passando o código e deixando nulo significar
 *    a loja, a vendedora sem cadastro no ERP passa a ver a base inteira — e
 *    nada na resposta diria isso.
 *
 * 2. NÍVEL INVENTADO NÃO CONSULTA. "Diamante" tem de voltar como
 *    `nivelDesconhecido`, e não como lista vazia: vazio soa como "você não
 *    tem nenhum", que é falso.
 *
 * 3. OS SEM DONA SE ANUNCIAM. 19 dos 48 clientes Ouro não têm
 *    `vendedora_codigo_erp` — medido em 09/10. Se o número não chegar ao
 *    texto, a gestão soma as carteiras, acha 29 e vai embora achando que viu
 *    a loja.
 * ==========================================================================
 */
describe('os clientes por fidelidade', () => {
  const pagina = (parcial: Record<string, unknown> = {}) => ({
    clientes: [
      {
        id: 'c-1',
        nome: 'Carla Oliveira',
        nivel: 'Ouro' as const,
        compras: 9,
        valorLiquido: 1148377,
        ultimaCompra: new Date('2026-08-12T12:00:00Z'),
        vendedoraNome: 'Marina',
      },
    ],
    total: 48,
    deslocamento: 0,
    semVendedora: 19,
    ...parcial,
  });

  describe('pela Helena, no canal da vendedora', () => {
    let carteira: { porFidelidade: jest.Mock };
    let servico: FerramentasVendedoraService;

    beforeEach(() => {
      carteira = { porFidelidade: jest.fn().mockResolvedValue(pagina()) };
      servico = new FerramentasVendedoraService(
        { execute: jest.fn() } as never,
        { vendas: jest.fn(), metas: jest.fn() } as never,
        { execute: jest.fn() } as never,
        {
          semComprar: jest.fn(),
          maioresCompradores: jest.fn(),
          porFidelidade: carteira.porFidelidade,
        } as never,
        { execute: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { resumo: jest.fn(), listar: jest.fn() } as never,
        { listarPorVendedora: jest.fn().mockResolvedValue([]) } as never,
        { execute: jest.fn() } as never,
      // A consulta de vendas (13/10) nao e exercitada aqui — entra no duble
      // porque o construtor a exige.
      { pecasPorFaixa: jest.fn() } as never,
      // RF36/RF37: guarda a tabela para virar arquivo. Mudo nestes testes.
      { guardar: jest.fn(), pegar: jest.fn() } as never,
      // RF38: o dossie da estrategia. Mudo aqui.
      { montar: jest.fn().mockResolvedValue('dossie') } as never,
        // A agenda: remarcar e cancelar compromisso.
        { handlers: () => ({}) } as never,
      );
    });

    const montar = (codigoErp: string | null = 'SEED-VD01') =>
      servico.montar({ vendedoraId: 'vd-1', codigoErp });

    it('consulta o que ELA VENDEU, pelo uuid que veio por closure', async () => {
      await montar().clientesPorFidelidade({ nivel: 'Ouro' });

      expect(carteira.porFidelidade).toHaveBeenCalledWith({
        escopo: { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        nivel: 'Ouro',
        mesesSemComprar: undefined,
        deslocamento: undefined,
      });
    });

    /**
     * ======================================================================
     * A LINHA DELA NÃO DIZ DE QUEM É A CARTEIRA DO CLIENTE — 02/12/2026.
     *
     * Com `CARTEIRA` esse sufixo era sempre o nome dela: redundante e
     * inofensivo. Com `VENDI_EU` a lista passou a conter o cliente da
     * carteira de outra pessoa (D11, 27 medidos), e o sufixo entregaria
     * **o nome da colega** no meio da resposta.
     *
     * A casa já classifica esse fato como administrativo: a ferramenta
     * `carteira_de_cliente` diz, com todas as letras, que é "exclusiva da
     * administracao". E o PDF desta mesma consulta já omite a coluna.
     * ======================================================================
     */
    it('a linha não entrega de quem é a carteira do cliente', async () => {
      carteira.porFidelidade.mockResolvedValue(
        pagina({
          clientes: [
            {
              id: 'c-9',
              nome: 'Cliente da colega',
              nivel: 'Ouro' as const,
              compras: 7,
              valorLiquido: 120000,
              ultimaCompra: new Date('2026-11-10T12:00:00Z'),
              vendedoraNome: 'Bianca',
            },
          ],
        }),
      );

      const r = await montar().clientesPorFidelidade({ nivel: 'Ouro' });

      expect(r.linhas[0]).toContain('Cliente da colega (Ouro)');
      expect(r.linhas[0]).not.toContain('Bianca');
      expect(r.linhas[0]).not.toContain('carteira');
      expect(r.linhas[0]).not.toContain('SEM VENDEDORA');
    });
    it('NÃO tem parâmetro de escopo — a aridade é a garantia', () => {
      // Um objeto de entrada com `nivel`, `mesesSemComprar` e `aPartirDe`, e
      // nada de "de quem": não existe campo para o modelo preencher com o
      // nome de uma colega.
      const ferramenta = montar().clientesPorFidelidade;
      expect(ferramenta.length).toBe(1);
    });

    /**
     * SEM CÓDIGO NO ERP ELA CONTINUA TENDO VENDA — 02/12/2026.
     *
     * A guarda antiga existia porque a lista saía da CARTEIRA, e sem código
     * não há carteira. Agora o nível sai da VENDA, que liga pelo uuid — e
     * toda vendedora tem um. O que não pode, nem aqui nem nunca, é o escopo
     * CAIR para LOJA por falta de um valor.
     */
    it('sem código no ERP ela ainda consulta pelo uuid, e nunca a loja', async () => {
      await montar(null).clientesPorFidelidade({});

      expect(carteira.porFidelidade).toHaveBeenCalledWith(
        expect.objectContaining({
          escopo: { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        }),
      );
      expect(carteira.porFidelidade).not.toHaveBeenCalledWith(
        expect.objectContaining({ escopo: { tipo: 'LOJA' } }),
      );
    });

    /**
     * FOCO DA REVISÃO 3 — "Sem compras" NÃO EXISTE NA MEDIDA DELA.
     *
     * Quem está na lista comprou com ela: é o que `VENDI_EU` quer dizer. Pedir
     * esse nível aqui não é pergunta inválida, é pergunta que não se aplica —
     * e lista vazia soaria como "você não tem nenhum", que é o mesmo defeito
     * que o `nivelDesconhecido` existe para evitar.
     */
    it('"Sem compras" não se aplica no canal dela, e ela diz isso', async () => {
      const r = await montar().clientesPorFidelidade({ nivel: 'Sem compras' });

      expect(carteira.porFidelidade).not.toHaveBeenCalled();
      expect(r.nivelNaoSeAplica).toBe(true);
      expect(r.nivelDesconhecido).toBeUndefined();
      expect(r.total).toBe(0);
    });

    it('nível inventado NÃO consulta, e diz que não existe', async () => {
      const r = await montar().clientesPorFidelidade({ nivel: 'Diamante' });

      expect(carteira.porFidelidade).not.toHaveBeenCalled();
      expect(r.nivelDesconhecido).toBe(true);
      expect(r.total).toBe(0);
    });

    it('aceita o nível como ela fala, em minúscula', async () => {
      await montar().clientesPorFidelidade({ nivel: 'ouro' });

      expect(carteira.porFidelidade).toHaveBeenCalledWith(
        expect.objectContaining({ nivel: 'Ouro' }),
      );
    });

    it('repassa "não compra há N meses" e a página seguinte', async () => {
      await montar().clientesPorFidelidade({
        nivel: 'Ouro',
        mesesSemComprar: 6,
        aPartirDe: 20,
      });

      expect(carteira.porFidelidade).toHaveBeenCalledWith(
        expect.objectContaining({ mesesSemComprar: 6, deslocamento: 20 }),
      );
    });

    it('a linha traz nome, compras e valor — e o corte vem em palavras', async () => {
      const r = await montar().clientesPorFidelidade({ nivel: 'Ouro' });

      expect(r.linhas[0]).toContain('Carla Oliveira (Ouro)');
      expect(r.linhas[0]).toContain('9 compras');
      // Sem isto a agente explicaria "Ouro é quem compra muito" ou chutaria
      // um número — e a gestora compararia com o cartão do painel.
      expect(r.cortes).toContain('6 compras ou mais');
      // E O CORTE DIZ DE QUE MEDIDA SE FALA — 02/12/2026. O número do corte
      // não muda; o que muda é o que se conta, e sem isto a vendedora
      // compararia o Ouro dela com o Ouro do painel, que é outro.
      expect(r.cortes).toContain('com você');
    });
  });

  describe('pela Anastasia, no canal da gestão', () => {
    let carteira: { porFidelidade: jest.Mock };
    let resolverVendedora: { execute: jest.Mock };
    let servico: FerramentasGestaoService;

    beforeEach(() => {
      carteira = { porFidelidade: jest.fn().mockResolvedValue(pagina()) };
      resolverVendedora = {
        execute: jest.fn().mockResolvedValue({
          status: 'OK',
          id: 'vd-1',
          nome: 'Marina',
          codigoErp: 'SEED-VD01',
        }),
      };
      servico = new FerramentasGestaoService(
        resolverVendedora as never,
        { execute: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { porMes: jest.fn(), porPeriodo: jest.fn() } as never,
        { porRecorte: jest.fn(), porDatas: jest.fn() } as never,
        { vendedoraDaSessao: (s: string) => s } as never,
        { listarSessoes: jest.fn().mockResolvedValue([]) } as never,
        { itens: jest.fn() } as never,
        { execute: jest.fn() } as never,
        SEM_FOTOS,
        { execute: jest.fn() } as never,
        { vendas: jest.fn(), metas: jest.fn() } as never,
        {
          semComprar: jest.fn(),
          maioresCompradores: jest.fn(),
          porFidelidade: carteira.porFidelidade,
        } as never,
        { execute: jest.fn() } as never,
        { resumo: jest.fn(), listar: jest.fn() } as never,
        { doDia: jest.fn() } as never,
        { execute: jest.fn() } as never,
        { listar: jest.fn(), buscarPorId: jest.fn() } as never,
        { buscarPorNomeParcial: jest.fn() } as never,
        { listarAguardandoGestao: jest.fn() } as never,
        { entre: jest.fn().mockResolvedValue([]) } as never,
      { listar: jest.fn().mockResolvedValue([]) } as never,
      // RF36/RF37: guarda a tabela para virar arquivo. Mudo nestes testes.
      { guardar: jest.fn(), pegar: jest.fn() } as never,
      // 22/10: criar catalogo pela conversa. Mudos nestes testes.
      { execute: jest.fn() } as never,
      { texto: jest.fn() } as never,
      { execute: jest.fn() } as never,
      // RF32: as pecas da lista entrando no catalogo.
      { findByCodigoErp: jest.fn() } as never,
      { criarFoto: jest.fn() } as never,
      // RF38: o dossie da estrategia de vendas.
      { montar: jest.fn().mockResolvedValue('dossie') } as never,
      // RF47: o catalogo em PDF. Mudo nestes testes.
      { execute: jest.fn() } as never,
        // O repositorio de empresas — 26/10/2026, as vendas por filial.
        { listar: jest.fn().mockResolvedValue([]) } as never,
      );
    });

    it('SEM nome de vendedora, a pergunta é da LOJA', async () => {
      const r = await servico.montar().gestaoFidelidade({ nivel: 'Ouro' });

      expect(carteira.porFidelidade).toHaveBeenCalledWith({
        escopo: { tipo: 'LOJA' },
        nivel: 'Ouro',
        mesesSemComprar: undefined,
        deslocamento: undefined,
      });
      expect(r.status).toBe('OK');
      expect(r.total).toBe(48);
    });

    it('e os 19 SEM DONA chegam na resposta', async () => {
      const r = await servico.montar().gestaoFidelidade({ nivel: 'Ouro' });

      // Este é o número que impede a gestão de somar as carteiras (29) e
      // achar que viu a loja (48).
      expect(r.semVendedora).toBe(19);
    });

    it('COM nome, conta o que ELA vendeu — e não a loja', async () => {
      const r = await servico
        .montar()
        .gestaoFidelidade({ nivel: 'Ouro', vendedora: 'Marina' });

      // 02/12/2026: era a carteira dela com o total do cliente; agora é o
      // que aquela vendedora vendeu, e é o mesmo número que ela ouve pela
      // Helena quando pergunta dos próprios clientes Ouro.
      expect(carteira.porFidelidade).toHaveBeenCalledWith(
        expect.objectContaining({
          escopo: { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        }),
      );
      expect(r.vendedora).toBe('Marina');
      // A frase "N sem vendedora" só é escrita quando a pergunta é da
      // LOJA, e por isso este zero é inofensivo. Desde 02/12/2026 ele
      // deixou de ser uma verdade sobre o dado: com `VENDI_EU` a lista
      // pode conter cliente sem dona na carteira.
      expect(r.semVendedora).toBe(0);
    });

    /**
     * ======================================================================
     * "SEM COMPRAS" DA KEYCIANE É PERGUNTA DE CARTEIRA — 02/12/2026.
     *
     * Com `VENDI_EU` a lista é "quem comprou com ela", e "sem compras" sai
     * vazia por definição: a gestão perguntaria quem nunca comprou e
     * ouviria "nenhum", sobre uma base que tem 616 clientes assim.
     *
     * É a mesma lógica da D2: "quem não comprou" é pergunta de
     * acompanhamento, não de desempenho, e ali a gestão olha a realidade.
     * Os outros níveis seguem a venda dela.
     * ======================================================================
     */
    it('"Sem compras" com nome volta a ser a CARTEIRA dela', async () => {
      await servico
        .montar()
        .gestaoFidelidade({ nivel: 'Sem compras', vendedora: 'Marina' });

      expect(carteira.porFidelidade).toHaveBeenCalledWith(
        expect.objectContaining({
          escopo: { tipo: 'CARTEIRA', vendedoraCodigoErp: 'SEED-VD01' },
          nivel: 'Sem compras',
        }),
      );
    });

    it('os outros níveis com nome seguem a venda dela', async () => {
      await servico
        .montar()
        .gestaoFidelidade({ nivel: 'Prata', vendedora: 'Marina' });

      expect(carteira.porFidelidade).toHaveBeenCalledWith(
        expect.objectContaining({
          escopo: { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        }),
      );
    });
    it('nome ambíguo pergunta qual, e não consulta nada', async () => {
      resolverVendedora.execute.mockResolvedValue({
        status: 'AMBIGUA',
        nomes: ['Marina Silva', 'Marina Costa'],
      });

      const r = await servico
        .montar()
        .gestaoFidelidade({ vendedora: 'Marina' });

      expect(carteira.porFidelidade).not.toHaveBeenCalled();
      expect(r.status).toBe('AMBIGUA');
      expect(r.nomes).toEqual(['Marina Silva', 'Marina Costa']);
    });

    it('vendedora fora da equipe não é alcançada', async () => {
      // A GERENTE_VENDAS só vê o time dela. `equipe` com outro id tem de
      // barrar antes da consulta.
      const r = await servico
        .montar({ equipe: ['vd-99'] })
        .gestaoFidelidade({ vendedora: 'Marina' });

      expect(carteira.porFidelidade).not.toHaveBeenCalled();
      expect(r.status).toBe('NAO_ENCONTRADA');
    });

    /**
     * VENDEDORA SEM CÓDIGO NO ERP — mudou de resposta em 02/12/2026.
     *
     * Antes devolvia vazio sem consultar, porque a lista saía da carteira e
     * sem código não há carteira. Agora o nível sai da VENDA, que liga pelo
     * uuid: ela é consultada como qualquer outra, e recebe vazio se não
     * vendeu. O que o teste continua guardando é o essencial — o escopo
     * NUNCA cai para LOJA por falta de um valor.
     */
    it('vendedora sem código no ERP consulta pelo uuid, e nunca a loja', async () => {
      resolverVendedora.execute.mockResolvedValue({
        status: 'OK',
        id: 'vd-1',
        nome: 'Marina',
        codigoErp: null,
      });

      await servico.montar().gestaoFidelidade({ vendedora: 'Marina' });

      expect(carteira.porFidelidade).toHaveBeenCalledWith(
        expect.objectContaining({
          escopo: { tipo: 'VENDI_EU', vendedoraId: 'vd-1' },
        }),
      );
      expect(carteira.porFidelidade).not.toHaveBeenCalledWith(
        expect.objectContaining({ escopo: { tipo: 'LOJA' } }),
      );
    });

    it('nível inventado não consulta, mesmo com vendedora', async () => {
      const r = await servico
        .montar()
        .gestaoFidelidade({ nivel: 'Diamante', vendedora: 'Marina' });

      expect(resolverVendedora.execute).not.toHaveBeenCalled();
      expect(carteira.porFidelidade).not.toHaveBeenCalled();
      expect(r.nivelDesconhecido).toBe(true);
    });

    it('sem nível, o corte diz que vêm todos — e qual é o de Ouro', async () => {
      const r = await servico.montar().gestaoFidelidade({});

      expect(carteira.porFidelidade).toHaveBeenCalledWith(
        expect.objectContaining({ nivel: undefined }),
      );
      expect(r.cortes).toContain('todos os níveis');
      expect(r.cortes).toContain('6 compras ou mais');
    });
  });
});
