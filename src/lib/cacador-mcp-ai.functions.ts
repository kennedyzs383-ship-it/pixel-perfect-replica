import { createServerFn } from '@tanstack/react-start';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import { getCacadorUserId, verifyCacadorSession } from './cacador-auth.server';
import { askCacadorWithMcp, askCacadorWhatsAppWithMcp } from './cacador-mcp-ai.server';

const AskSchema = z.object({ message: z.string().trim().min(1).max(4000), context: z.string().max(4000).optional(), channelId: z.string().uuid().optional() });

export const askCacadorWithMcpFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => AskSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store');
    const ownerId = await getCacadorUserId(getRequest().headers);
    if (!ownerId) throw new Error('Inicia sessão no Caçador.');
    if (data.channelId) {
      const url = process.env.SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) throw new Error('Validação segura do canal MCP não está configurada.');
      const { createClient } = await import('@supabase/supabase-js');
      const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: channel, error } = await admin.from('whatsapp_business_channels').select('id').eq('id', data.channelId).eq('owner_id', ownerId).eq('status', 'active').maybeSingle();
      if (error || !channel) throw new Error('O canal WhatsApp selecionado não pertence a este proprietário ou não está ativo.');
    }
    return askCacadorWithMcp(data.message, data.context, data.channelId);
  });


/** Endpoint exclusivo da inbox WhatsApp; não altera o cérebro global da aplicação. */
export const askCacadorWhatsAppWithMcpFn = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => AskSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'no-store');
    if (!await verifyCacadorSession(getRequest().headers)) throw new Error('Inicia sessão no Caçador.');
    return askCacadorWhatsAppWithMcp(data.message, data.context);
  });
