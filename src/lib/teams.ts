// The request model for the customer's teams. For the server and the terminal
// scripts (cli/), which load it as plain Node: a Client Component gets teams as
// props.
import { customer } from "./customer";
import { requestModel } from "./request-model";

export const {
  TEAMS,
  TEAM_LABELS,
  NewRequestSchema,
  WorkRequestSchema,
  RequestFilterSchema,
} = requestModel(customer.teams);
