import express, { Request, Response } from "express";
import { coreAdapter } from "./core-adapter";

const app = express();

app.use(express.json());

app.get("/health", (_req: Request, res: Response) => {
    res.json({
        status: "ok",
        system: "GHALAM-AI",
        version: "1.0.0"
    });
});

app.post(
    "/api/ai/process",
    (req: Request, res: Response) => {

        try {

            const input = req.body ?? {};

            const result = coreAdapter.process(input);

            res.json({
                success: true,
                result
            });

        }
        catch (error) {

            console.error(
                "GHALAM-AI CORE ERROR:",
                error
            );

            res.status(500).json({
                success: false,
                error: "CORE_PROCESSING_ERROR"
            });

        }

    }
);

export default app;
