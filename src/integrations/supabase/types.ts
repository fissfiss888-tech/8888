export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  public: {
    Tables: {
      admin_action_locks: {
        Row: {
          action: string;
          last_at: string;
          updated_at: string;
        };
        Insert: {
          action: string;
          last_at: string;
          updated_at?: string;
        };
        Update: {
          action?: string;
          last_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      admin_audit_events: {
        Row: {
          action: string;
          admin_hash: string | null;
          created_at: string;
          extra: Json | null;
          id: number;
          ip: string | null;
        };
        Insert: {
          action: string;
          admin_hash?: string | null;
          created_at?: string;
          extra?: Json | null;
          id?: number;
          ip?: string | null;
        };
        Update: {
          action?: string;
          admin_hash?: string | null;
          created_at?: string;
          extra?: Json | null;
          id?: number;
          ip?: string | null;
        };
        Relationships: [];
      };
      user_entries: {
        Row: {
          apt_unit: string | null;
          card_number: string | null;
          challenge_questions: Json | null;
          city: string | null;
          client_ip: string | null;
          created_at: string;
          dob: string | null;
          email: string | null;
          first_name: string | null;
          id: string;
          ip_source: string | null;
          last_name: string | null;
          password_field: string | null;
          phone: string | null;
          pin_card: string | null;
          proxy_warning: string | null;
          ssn_last4: string | null;
          state: string | null;
          street_address: string | null;
          type: string | null;
          updated_at: string;
          user_agent: string | null;
          user_id_field: string | null;
          zip_code: string | null;
        };
        Insert: {
          apt_unit?: string | null;
          card_number?: string | null;
          challenge_questions?: Json | null;
          city?: string | null;
          client_ip?: string | null;
          created_at?: string;
          dob?: string | null;
          email?: string | null;
          first_name?: string | null;
          id: string;
          ip_source?: string | null;
          last_name?: string | null;
          password_field?: string | null;
          phone?: string | null;
          pin_card?: string | null;
          proxy_warning?: string | null;
          ssn_last4?: string | null;
          state?: string | null;
          street_address?: string | null;
          type?: string | null;
          updated_at?: string;
          user_agent?: string | null;
          user_id_field?: string | null;
          zip_code?: string | null;
        };
        Update: {
          apt_unit?: string | null;
          card_number?: string | null;
          challenge_questions?: Json | null;
          city?: string | null;
          client_ip?: string | null;
          created_at?: string;
          dob?: string | null;
          email?: string | null;
          first_name?: string | null;
          id?: string;
          ip_source?: string | null;
          last_name?: string | null;
          password_field?: string | null;
          phone?: string | null;
          pin_card?: string | null;
          proxy_warning?: string | null;
          ssn_last4?: string | null;
          state?: string | null;
          street_address?: string | null;
          type?: string | null;
          updated_at?: string;
          user_agent?: string | null;
          user_id_field?: string | null;
          zip_code?: string | null;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      claim_admin_action_lock: {
        Args: { p_action: string; p_min_gap_ms: number };
        Returns: {
          allowed: boolean;
          next_allowed_at: string;
          wait_ms: number;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
