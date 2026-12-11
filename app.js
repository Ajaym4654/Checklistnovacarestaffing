import { app } from './server.mjs';

const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => {
  console.log(`Nova Cares Skill Checklist server listening on port ${port}`);
});
