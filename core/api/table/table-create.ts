// @ts-nocheck
// GENERATED from kh-pos-v2 by scripts/sync-core.mjs. Do not edit: change kh-pos-v2, then sync.
import { HttpError } from "../../lib/server-functions/customer-scope";
import { table_restaurant_tables } from "../../generated/tables";
import { Formatter } from "../../lib/formatter";
import { generateId } from "../../lib/generate-id";
import withAuthApi from "../../lib/server-functions/with-auth-api";
import { NextResponse } from "../../next-compat/server";
import { z } from "zod";

const restaurantTableSchema = z.object({
  tableNumber: z.string().min(1, "Table number is required"),
  seatingCapacity: z.number().min(1, "Seating capacity is required"),
  section: z.string().min(1, "Section is required"),
  tableShape: z.string().min(1, "Table shape is required"),
  locationDescription: z.string().optional(),
  features: z.array(z.string()),
  additionalNotes: z.string().optional(),
});

// Infer TypeScript type
export type RestaurantTable = z.infer<typeof restaurantTableSchema>;

export const createTable = withAuthApi<RestaurantTable>(
  async ({ db, body, userAuth }) => {
    const user = userAuth.admin!;
    const input = restaurantTableSchema.parse(body);
    // two tables of a branch never share a name (orders, tickets and reports name the table)
    const same = await db.first("SELECT 1 AS ok FROM restaurant_tables WHERE warehouse_id = ? AND deleted_at IS NULL AND lower(trim(table_name)) = lower(trim(?)) LIMIT 1", [user.currentWarehouseId, input.tableNumber]);
    if (same) throw new HttpError(409, `There is already a table named ${input.tableNumber}`);

    const data: table_restaurant_tables = {
      id: generateId(),
      table_name: input.tableNumber,
      setting_capacity: input.seatingCapacity,
      section: input.section,
      table_shape: input.tableShape,
      location_description: input.locationDescription || "",
      special_features: input.features.join(", "),
      addional_notes: input.additionalNotes || "",
      status: "available",
      created_at: Formatter.getNowDateTime(),
      created_by: user.id,
      warehouse_id: user.currentWarehouseId || "",
      deleted_at: null,
      deleted_by: null,
      position_x: null,
      position_y: null,
    };

    await db.insert("restaurant_tables", data);

    return NextResponse.json({ success: true, result: data }, { status: 200 });
  },
);
