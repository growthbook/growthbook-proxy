import express, { Request, Response } from "express";
import { renderPrometheusMetrics } from "../services/refreshMetrics";

const getMetrics = (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
  res.status(200).send(renderPrometheusMetrics());
};

export const metricsRouter = express.Router();

metricsRouter.get("/", getMetrics);
