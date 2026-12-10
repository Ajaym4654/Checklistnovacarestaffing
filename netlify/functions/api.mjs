import serverless from 'serverless-http';
import { app, initDatabase } from '../../server.mjs';

const expressHandler = serverless(app);

export const handler = async (event, context) => {
  await initDatabase();
  const prefix = '/.netlify/functions/api';
  if (event.path.startsWith(prefix)) event.path = '/api' + event.path.slice(prefix.length);
  return expressHandler(event, context);
};
