// @ts-nocheck
// GENERATED from kh-pos-v2 by scripts/sync-core.mjs. Do not edit: change kh-pos-v2, then sync.
import { HttpError } from "../../lib/server-functions/customer-scope";
import { table_restaurant_tables } from "../../generated/tables";
import withAuthApi from "../../lib/server-functions/with-auth-api";
import { NextResponse } from "../../next-compat/server";
import { z } from "zod";

const restaurantTableSchema = z.object({
  id: z.string(),
  tableNumber: z.string().min(1, "Table number is required"),
  seatingCapacity: z.number().min(1, "Seating capacity is required"),
  section: z.string().min(1, "Section is required"),
  tableShape: z.string().min(1, "Table shape is required"),
  locationDescription: z.string().optional(),
  features: z.array(z.string()),
  additionalNotes: z.string().optional(),
});

// Infer TypeScript type
export type RestaurantUpdateTable = z.infer<typeof restaurantTableSchema>;

export const updateTable = withAuthApi<RestaurantUpdateTable>(
  async ({ db, body }) => {
    const input = restaurantTableSchema.parse(body);
    // another table of the same branch with that name: refused
    const same = await db.first(
      "SELECT 1 AS ok FROM restaurant_tables t JOIN restaurant_tables me ON me.id = ? WHERE t.warehouse_id = me.warehouse_id AND t.id <> me.id AND t.deleted_at IS NULL AND lower(trim(t.table_name)) = lower(trim(?)) LIMIT 1",
      [input.id, input.tableNumber],
    );
    if (same) throw new HttpError(409, `There is already a table named ${input.tableNumber}`);

    const data = {
      table_name: input.tableNumber,
      setting_capacity: input.seatingCapacity,
      section: input.section,
      table_shape: input.tableShape,
      location_description: input.locationDescription || "",
      special_features: input.features.join(", "),
      addional_notes: input.additionalNotes || "",
    };

    await db
      .table<table_restaurant_tables>("restaurant_tables")
      .update(data)
      .where({ id: input.id });

    return NextResponse.json(
      { success: true, result: { ...data, id: input.id } },
      { status: 200 }
    );
  }
);
