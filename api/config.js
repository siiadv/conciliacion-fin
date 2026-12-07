// Entrega a la app la URL y la clave pública (anon) de Supabase, tomadas de las variables de entorno de Vercel.
// La clave anon es pública por diseño: los datos los protege el login y las reglas RLS de la base.
module.exports = (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({url: process.env.SUPABASE_URL || null, anonKey: process.env.SUPABASE_ANON_KEY || null});
};
