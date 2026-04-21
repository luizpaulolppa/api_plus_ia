import { buildApp } from "./app.js";
import { env } from "./config/env.js";

async function bootstrap() {
    const app = await buildApp();
    const port = env.PORT;
    const host = env.HOST;

    try {
        await app.listen({ port, host });
        app.log.info(`Server is running on ${host}:${port} 🚀`);
    } catch (error) {
        app.log.error(error, "Falha ao iniciar o servidor");
        process.exit(1);
    }
}

bootstrap();