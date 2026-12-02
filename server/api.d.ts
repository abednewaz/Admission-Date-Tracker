import type { Request, Response } from 'express';

declare module '../api/*.js' {
  const handler: (req: Request, res: Response) => Promise<unknown> | unknown;
  export default handler;
}
