import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SincronizarEventosClienteDto } from './sincronizar-eventos-cliente.dto';

/**
 * AS DATAS DO CLIENTE — RF20, O DTO.
 *
 * ==========================================================================
 * O PORTAO E O MESMO DA MOVIMENTACAO, E ELE MORDE O DOCUMENTO INTEIRO.
 *
 * O `main.ts` roda a ValidationPipe com `forbidNonWhitelisted: true`. Campo
 * que o DTO nao declara nao e ignorado: derruba o CORPO TODO com 400. Foi a
 * licao de 18/12 no desconto, quando a grafia colada do integrador fez o
 * documento inteiro ser recusado.
 *
 * Por isso a grafia precisa ser combinada ANTES do primeiro envio, e por isso
 * este spec reproduz a pipe de verdade em vez de confiar no DTO sozinho.
 * ==========================================================================
 */
function validar(payload: unknown) {
  const dto = plainToInstance(SincronizarEventosClienteDto, payload);
  const erros = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, erros };
}

/** O cliente na NOSSA base — decisao dele: so o nosso UUID. */
const CLIENTE = '9ee6f101-0000-4000-8000-000000000001';

const CORPO = {
  idCliente: CLIENTE,
  eventos: [
    { tipoIdErp: '9000000041', tipoCodigoErp: 'ANIVER', data: '1985-03-14' },
    { tipoIdErp: '9000000042', tipoCodigoErp: 'CASAMENTO', data: '2010-09-02' },
  ],
};

describe('as datas do cliente — o DTO', () => {
  it('aceita o corpo com os dois eventos', () => {
    const { erros } = validar(CORPO);
    expect(erros.map((e) => e.property)).toEqual([]);
  });

  /* O NOSSO UUID, e nao o id do ERP — decisao dele em 18/12. */
  it('recusa idCliente que nao e UUID', () => {
    const { erros } = validar({ ...CORPO, idCliente: '000001691487' });
    expect(erros.map((e) => e.property)).toContain('idCliente');
  });

  it('exige o idCliente', () => {
    const { erros } = validar({ eventos: CORPO.eventos });
    expect(erros.map((e) => e.property)).toContain('idCliente');
  });

  // ========================================================================
  // A LICAO DE 18/12: campo fora do DTO derruba o CORPO INTEIRO.
  //
  // Nao e o campo que e ignorado — e a requisicao que morre. Se o integrador
  // mandar `dataevento` colado, como fez no desconto, nenhuma data daquele
  // cliente entra. A resposta e consertar quem envia, nao abrir a porta.
  // ========================================================================
  it('campo fora da grafia da casa derruba o corpo inteiro', () => {
    const { erros } = validar({
      ...CORPO,
      eventos: [
        { tipoIdErp: '9000000041', tipocodigoerp: 'ANIVER', data: '1985-03-14' },
      ],
    });
    expect(erros.length).toBeGreaterThan(0);
  });

  it('recusa data fora do formato ISO', () => {
    const { erros } = validar({
      ...CORPO,
      eventos: [{ tipoIdErp: '9000000041', data: '14/03/1985' }],
    });
    expect(erros.length).toBeGreaterThan(0);
  });

  it('exige o tipoIdErp — e por ele que a linha se casa', () => {
    const { erros } = validar({
      ...CORPO,
      eventos: [{ tipoCodigoErp: 'ANIVER', data: '1985-03-14' }],
    });
    expect(erros.length).toBeGreaterThan(0);
  });

  /* O ROTULO PODE FALTAR: quem identifica e o id, nao o codigo. */
  it('aceita evento sem tipoCodigoErp', () => {
    const { erros } = validar({
      ...CORPO,
      eventos: [{ tipoIdErp: '9000000041', data: '1985-03-14' }],
    });
    expect(erros.map((e) => e.property)).toEqual([]);
  });

  /* LISTA VAZIA E COMO SE LIMPA — e precisa ser distinguivel de ausente. */
  it('aceita a lista vazia', () => {
    const { erros } = validar({ idCliente: CLIENTE, eventos: [] });
    expect(erros.map((e) => e.property)).toEqual([]);
  });

  /* AUSENTE NAO E VAZIA: ausente nao mexe em nada. Ver o caso de uso. */
  it('aceita o corpo sem a lista, e ela fica undefined', () => {
    const { dto, erros } = validar({ idCliente: CLIENTE });
    expect(erros.map((e) => e.property)).toEqual([]);
    expect(dto.eventos).toBeUndefined();
  });
});
