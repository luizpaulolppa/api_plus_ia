import fastify from "fastify";
import cors from "@fastify/cors";

import { carsRoutes } from "./modules/cars/cars.routes.js";

export async function buildApp() {
    const app = fastify({
        logger: true,
    });

    await app.register(cors, { origin: true });

    app.get("/", async (req, res) => {
        return { message: "Hello World" };
    });

    app.register(carsRoutes);

    return app;
}