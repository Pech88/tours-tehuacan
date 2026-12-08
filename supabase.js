import { createClient } from '@supabase/supabase-js';

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL || 'https://gujdphqivdarzairobgz.supabase.co';

const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_WFOfzrMRgoeUZ_K4GdDtLw_0tBDqNuJ';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const BANK_ACCOUNTS = [
  {
    id: 'maria',
    shortLabel: 'Banorte (María)',
    bank: 'BANORTE',
    holder: 'María de Jesús Herrera Rendón',
    cardNumber: '5264246831944813',
    clabe: '072670012809081786',
    accountNumber: '1280908178',
  },
  {
    id: 'andres',
    shortLabel: 'Banorte (Andrés)',
    bank: 'BANORTE',
    holder: 'Andrés Lara González',
    cardNumber: '4189140095297122',
    clabe: '072670012542324182',
    accountNumber: '1254232418',
  },
];

export function getBankAccountById(accountId) {
  return (
    BANK_ACCOUNTS.find((acc) => acc.id === accountId) ||
    BANK_ACCOUNTS[0]
  );
}

export const BRAND_INFO = {
  agencyName: 'Tours Tehuacán',
  rnt: '35211561c7dc1',
  slogan: 'EL VIAJE QUE TE MERECES',
  phone: '2381280864',
  whatsapp: '2381280864',
  facebook: 'Tours Tehuacán',
  email: 'tourstehuacan@gmail.com',
  bucketName: 'comprobantes',
  bankAccounts: BANK_ACCOUNTS,
  colors: {
    royalBlue: '#1F4FBE',
    orange: '#F58220',
    limeGreen: '#A6CE39',
    vivoRed: '#E30613',
    skyBlue: '#5AB4E6',
    grayBg: '#F4F6F8',
    black: '#111111',
  },
};
