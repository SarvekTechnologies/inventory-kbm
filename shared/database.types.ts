export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      app_settings: {
        Row: {
          key: string
          updated_at: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          value: NonNullable<Json>
        }
        Update: {
          key?: string
          updated_at?: string
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          changes: Json | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: number
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          changes?: Json | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: never
        }
        Update: {
          action?: string
          actor_id?: string | null
          changes?: Json | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: never
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          active: boolean
          created_at: string
          id: string
          name: string
          name_norm: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          name: string
          name_norm?: never
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          name?: string
          name_norm?: never
          updated_at?: string
        }
        Relationships: []
      }
      companies: {
        Row: {
          active: boolean
          created_at: string
          id: string
          name: string
          name_norm: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          name: string
          name_norm?: never
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          name?: string
          name_norm?: never
          updated_at?: string
        }
        Relationships: []
      }
      damage_reports: {
        Row: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          godown_id: string
          id: number
          photo_paths: string[]
          product_id: string
          qty: number
          reason: string
          report_no: string | null
          reported_by: string | null
          status: string
          unit: Database["public"]["Enums"]["stock_unit"]
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          godown_id: string
          id?: never
          photo_paths?: string[]
          product_id: string
          qty: number
          reason: string
          report_no?: never
          reported_by?: string | null
          status?: string
          unit: Database["public"]["Enums"]["stock_unit"]
          version?: number
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          godown_id?: string
          id?: never
          photo_paths?: string[]
          product_id?: string
          qty?: number
          reason?: string
          report_no?: never
          reported_by?: string | null
          status?: string
          unit?: Database["public"]["Enums"]["stock_unit"]
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "damage_reports_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "damage_reports_godown_id_fkey"
            columns: ["godown_id"]
            isOneToOne: false
            referencedRelation: "godowns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "damage_reports_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "damage_reports_reported_by_fkey"
            columns: ["reported_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      damage_resolutions: {
        Row: {
          created_at: string
          created_by: string | null
          godown_id: string
          id: number
          kind: string
          note: string | null
          product_id: string
          qty: number
          txn_no: string | null
          unit: Database["public"]["Enums"]["stock_unit"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          godown_id: string
          id?: never
          kind: string
          note?: string | null
          product_id: string
          qty: number
          txn_no?: never
          unit: Database["public"]["Enums"]["stock_unit"]
        }
        Update: {
          created_at?: string
          created_by?: string | null
          godown_id?: string
          id?: never
          kind?: string
          note?: string | null
          product_id?: string
          qty?: number
          txn_no?: never
          unit?: Database["public"]["Enums"]["stock_unit"]
        }
        Relationships: [
          {
            foreignKeyName: "damage_resolutions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "damage_resolutions_godown_id_fkey"
            columns: ["godown_id"]
            isOneToOne: false
            referencedRelation: "godowns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "damage_resolutions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      display_locations: {
        Row: {
          active: boolean
          area: string
          created_at: string
          description: string | null
          floor: string | null
          id: string
          location_key: string | null
          section: string | null
          spot: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          area: string
          created_at?: string
          description?: string | null
          floor?: string | null
          id?: string
          location_key?: never
          section?: string | null
          spot?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          area?: string
          created_at?: string
          description?: string | null
          floor?: string | null
          id?: string
          location_key?: never
          section?: string | null
          spot?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      display_movements: {
        Row: {
          created_at: string
          created_by: string | null
          godown_id: string
          group_id: string
          id: number
          kind: string
          location_id: string
          note: string | null
          product_id: string
          qty: number
          txn_no: string | null
          unit: Database["public"]["Enums"]["stock_unit"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          godown_id: string
          group_id: string
          id?: never
          kind: string
          location_id: string
          note?: string | null
          product_id: string
          qty: number
          txn_no?: never
          unit: Database["public"]["Enums"]["stock_unit"]
        }
        Update: {
          created_at?: string
          created_by?: string | null
          godown_id?: string
          group_id?: string
          id?: never
          kind?: string
          location_id?: string
          note?: string | null
          product_id?: string
          qty?: number
          txn_no?: never
          unit?: Database["public"]["Enums"]["stock_unit"]
        }
        Relationships: [
          {
            foreignKeyName: "display_movements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "display_movements_godown_id_fkey"
            columns: ["godown_id"]
            isOneToOne: false
            referencedRelation: "godowns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "display_movements_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "display_locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "display_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      display_stock: {
        Row: {
          location_id: string
          placed_at: string
          product_id: string
          qty: number
          source_godown_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          location_id: string
          placed_at?: string
          product_id: string
          qty?: number
          source_godown_id: string
          updated_at?: string
        }
        Update: {
          location_id?: string
          placed_at?: string
          product_id?: string
          qty?: number
          source_godown_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "display_stock_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "display_locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "display_stock_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "display_stock_source_godown_id_fkey"
            columns: ["source_godown_id"]
            isOneToOne: false
            referencedRelation: "godowns"
            referencedColumns: ["id"]
          },
        ]
      }
      godowns: {
        Row: {
          active: boolean
          address: string | null
          created_at: string
          id: string
          name: string
          name_norm: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          address?: string | null
          created_at?: string
          id?: string
          name: string
          name_norm?: never
          updated_at?: string
        }
        Update: {
          active?: boolean
          address?: string | null
          created_at?: string
          id?: string
          name?: string
          name_norm?: never
          updated_at?: string
        }
        Relationships: []
      }
      loading_slip_items: {
        Row: {
          godown_id: string
          id: number
          line_no: number
          product_id: string
          qty: number
          qty_stock_unit: number | null
          slip_id: string
          unit: Database["public"]["Enums"]["stock_unit"]
        }
        ComputedFields: never
        Insert: {
          godown_id: string
          id?: never
          line_no: number
          product_id: string
          qty: number
          qty_stock_unit?: number | null
          slip_id: string
          unit: Database["public"]["Enums"]["stock_unit"]
        }
        Update: {
          godown_id?: string
          id?: never
          line_no?: number
          product_id?: string
          qty?: number
          qty_stock_unit?: number | null
          slip_id?: string
          unit?: Database["public"]["Enums"]["stock_unit"]
        }
        Relationships: [
          {
            foreignKeyName: "loading_slip_items_godown_id_fkey"
            columns: ["godown_id"]
            isOneToOne: false
            referencedRelation: "godowns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loading_slip_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loading_slip_items_slip_id_fkey"
            columns: ["slip_id"]
            isOneToOne: false
            referencedRelation: "loading_slips"
            referencedColumns: ["id"]
          },
        ]
      }
      loading_slips: {
        Row: {
          attachment_path: string | null
          attachment_removed_at: string | null
          attachment_type: string | null
          cancelled_at: string | null
          content_fingerprint: string | null
          created_at: string
          created_by: string | null
          customer_name: string | null
          extra_attachment_paths: string[]
          finalized_at: string | null
          finalized_by: string | null
          id: string
          idempotency_key: string | null
          notes: string | null
          preview_paths: string[]
          rejected_at: string | null
          rejected_by: string | null
          rejected_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          reversed_reason: string | null
          slip_no: string
          source: Database["public"]["Enums"]["slip_source"]
          status: Database["public"]["Enums"]["slip_status"]
          submitted_at: string | null
          updated_at: string
          upload_completed_at: string | null
          upload_error: string | null
          upload_file_count: number | null
          upload_registered_at: string | null
          upload_started_at: string | null
          upload_status: Database["public"]["Enums"]["slip_upload_status"] | null
          upload_stored_at: string | null
          vehicle_no: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          attachment_path?: string | null
          attachment_removed_at?: string | null
          attachment_type?: string | null
          cancelled_at?: string | null
          content_fingerprint?: string | null
          created_at?: string
          created_by?: string | null
          customer_name?: string | null
          extra_attachment_paths?: string[]
          finalized_at?: string | null
          finalized_by?: string | null
          id?: string
          idempotency_key?: string | null
          notes?: string | null
          preview_paths?: string[]
          rejected_at?: string | null
          rejected_by?: string | null
          rejected_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          slip_no: string
          source?: Database["public"]["Enums"]["slip_source"]
          status?: Database["public"]["Enums"]["slip_status"]
          submitted_at?: string | null
          updated_at?: string
          upload_completed_at?: string | null
          upload_error?: string | null
          upload_file_count?: number | null
          upload_registered_at?: string | null
          upload_started_at?: string | null
          upload_status?: Database["public"]["Enums"]["slip_upload_status"] | null
          upload_stored_at?: string | null
          vehicle_no?: string | null
          version?: number
        }
        Update: {
          attachment_path?: string | null
          attachment_removed_at?: string | null
          attachment_type?: string | null
          cancelled_at?: string | null
          content_fingerprint?: string | null
          created_at?: string
          created_by?: string | null
          customer_name?: string | null
          extra_attachment_paths?: string[]
          finalized_at?: string | null
          finalized_by?: string | null
          id?: string
          idempotency_key?: string | null
          notes?: string | null
          preview_paths?: string[]
          rejected_at?: string | null
          rejected_by?: string | null
          rejected_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          slip_no?: string
          source?: Database["public"]["Enums"]["slip_source"]
          status?: Database["public"]["Enums"]["slip_status"]
          submitted_at?: string | null
          updated_at?: string
          upload_completed_at?: string | null
          upload_error?: string | null
          upload_file_count?: number | null
          upload_registered_at?: string | null
          upload_started_at?: string | null
          upload_status?: Database["public"]["Enums"]["slip_upload_status"] | null
          upload_stored_at?: string | null
          vehicle_no?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "loading_slips_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loading_slips_finalized_by_fkey"
            columns: ["finalized_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loading_slips_rejected_by_fkey"
            columns: ["rejected_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loading_slips_reversed_by_fkey"
            columns: ["reversed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          active: boolean
          category_id: string | null
          company_id: string
          created_at: string
          damaged_total: number
          display_total: number
          id: string
          image_path: string | null
          is_low_stock: boolean | null
          low_stock_threshold: number
          photo_paths: string[]
          pieces_per_box: number | null
          size_id: string
          sqft_per_box: number | null
          sqft_per_piece: number | null
          stock_unit: Database["public"]["Enums"]["stock_unit"]
          tile_code: string
          tile_code_norm: string | null
          total_qty: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          category_id?: string | null
          company_id: string
          created_at?: string
          damaged_total?: number
          display_total?: number
          id?: string
          image_path?: string | null
          is_low_stock?: never
          low_stock_threshold?: number
          photo_paths?: string[]
          pieces_per_box?: number | null
          size_id: string
          sqft_per_box?: number | null
          sqft_per_piece?: number | null
          stock_unit?: Database["public"]["Enums"]["stock_unit"]
          tile_code: string
          tile_code_norm?: never
          total_qty?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          category_id?: string | null
          company_id?: string
          created_at?: string
          damaged_total?: number
          display_total?: number
          id?: string
          image_path?: string | null
          is_low_stock?: never
          low_stock_threshold?: number
          photo_paths?: string[]
          pieces_per_box?: number | null
          size_id?: string
          sqft_per_box?: number | null
          sqft_per_piece?: number | null
          stock_unit?: Database["public"]["Enums"]["stock_unit"]
          tile_code?: string
          tile_code_norm?: never
          total_qty?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_size_id_fkey"
            columns: ["size_id"]
            isOneToOne: false
            referencedRelation: "sizes"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          active: boolean
          created_at: string
          full_name: string
          id: string
          phone: string | null
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          full_name: string
          id: string
          phone?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          full_name?: string
          id?: string
          phone?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
        }
        Relationships: []
      }
      sizes: {
        Row: {
          active: boolean
          created_at: string
          id: string
          label: string
          label_norm: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          label: string
          label_norm?: never
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          label?: string
          label_norm?: never
          updated_at?: string
        }
        Relationships: []
      }
      slip_counters: {
        Row: {
          day: string
          last_no: number
        }
        ComputedFields: never
        Insert: {
          day: string
          last_no: number
        }
        Update: {
          day?: string
          last_no?: number
        }
        Relationships: []
      }
      slip_upload_files: {
        Row: {
          bytes_uploaded: number
          checksum_sha256: string
          created_at: string
          created_by: string | null
          error_message: string | null
          file_index: number
          file_type: string
          id: string
          mime_type: string
          original_name: string
          original_size: number
          preview_path: string | null
          slip_id: string
          storage_path: string
          tus_upload_url: string | null
          updated_at: string
          upload_size: number
          upload_status: Database["public"]["Enums"]["slip_upload_status"]
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          bytes_uploaded?: number
          checksum_sha256: string
          created_at?: string
          created_by?: string | null
          error_message?: string | null
          file_index: number
          file_type: string
          id?: string
          mime_type: string
          original_name: string
          original_size: number
          preview_path?: string | null
          slip_id: string
          storage_path: string
          tus_upload_url?: string | null
          updated_at?: string
          upload_size: number
          upload_status?: Database["public"]["Enums"]["slip_upload_status"]
          verified_at?: string | null
        }
        Update: {
          bytes_uploaded?: number
          checksum_sha256?: string
          created_at?: string
          created_by?: string | null
          error_message?: string | null
          file_index?: number
          file_type?: string
          id?: string
          mime_type?: string
          original_name?: string
          original_size?: number
          preview_path?: string | null
          slip_id?: string
          storage_path?: string
          tus_upload_url?: string | null
          updated_at?: string
          upload_size?: number
          upload_status?: Database["public"]["Enums"]["slip_upload_status"]
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "slip_upload_files_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "slip_upload_files_slip_id_fkey"
            columns: ["slip_id"]
            isOneToOne: false
            referencedRelation: "loading_slips"
            referencedColumns: ["id"]
          },
        ]
      }
      stock: {
        Row: {
          damaged_qty: number
          display_qty: number
          godown_id: string
          product_id: string
          qty: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          damaged_qty?: number
          display_qty?: number
          godown_id: string
          product_id: string
          qty?: number
          updated_at?: string
        }
        Update: {
          damaged_qty?: number
          display_qty?: number
          godown_id?: string
          product_id?: string
          qty?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_godown_id_fkey"
            columns: ["godown_id"]
            isOneToOne: false
            referencedRelation: "godowns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          created_at: string
          created_by: string | null
          godown_id: string
          group_id: string | null
          id: number
          kind: Database["public"]["Enums"]["movement_kind"]
          note: string | null
          product_id: string
          qty_after: number
          qty_change: number
          slip_id: string | null
          unit: Database["public"]["Enums"]["stock_unit"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          godown_id: string
          group_id?: string | null
          id?: never
          kind: Database["public"]["Enums"]["movement_kind"]
          note?: string | null
          product_id: string
          qty_after: number
          qty_change: number
          slip_id?: string | null
          unit: Database["public"]["Enums"]["stock_unit"]
        }
        Update: {
          created_at?: string
          created_by?: string | null
          godown_id?: string
          group_id?: string | null
          id?: never
          kind?: Database["public"]["Enums"]["movement_kind"]
          note?: string | null
          product_id?: string
          qty_after?: number
          qty_change?: number
          slip_id?: string | null
          unit?: Database["public"]["Enums"]["stock_unit"]
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_godown_id_fkey"
            columns: ["godown_id"]
            isOneToOne: false
            referencedRelation: "godowns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_slip_id_fkey"
            columns: ["slip_id"]
            isOneToOne: false
            referencedRelation: "loading_slips"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _apply_damage: {
        Args: {
          p_note: string
          p_report: Omit<
            Database["public"]["Tables"]["damage_reports"]["Row"],
            Database["public"]["Tables"]["damage_reports"]["ComputedFields"]
          >
        }
        Returns: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          godown_id: string
          id: number
          photo_paths: string[]
          product_id: string
          qty: number
          reason: string
          report_no: string | null
          reported_by: string | null
          status: string
          unit: Database["public"]["Enums"]["stock_unit"]
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "damage_reports"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _apply_stock: {
        Args: {
          p_delta: number
          p_godown_id: string
          p_group_id?: string
          p_kind: Database["public"]["Enums"]["movement_kind"]
          p_note?: string
          p_product_id: string
          p_slip_id?: string
        }
        Returns: number
      }
      _audit: {
        Args: {
          p_action: string
          p_changes?: Json
          p_entity_id: string
          p_entity_type: string
        }
        Returns: undefined
      }
      _check_attachment: {
        Args: { p_path: string; p_type: string }
        Returns: undefined
      }
      _check_attachments: { Args: { p_paths: string[] }; Returns: undefined }
      _check_qty: {
        Args: {
          p_allow_zero?: boolean
          p_qty: number
          p_unit: Database["public"]["Enums"]["stock_unit"]
        }
        Returns: undefined
      }
      _display_label: { Args: { p_location_id: string }; Returns: string }
      _fail: {
        Args: { p_code: string; p_detail?: Json; p_message: string }
        Returns: undefined
      }
      _import_qty: {
        Args: {
          p_boxes: number
          p_code: string
          p_ppb: number
          p_qty: number
          p_unit: Database["public"]["Enums"]["stock_unit"]
        }
        Returns: number
      }
      _lock_damage_report: {
        Args: { p_id: number; p_version: number }
        Returns: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          godown_id: string
          id: number
          photo_paths: string[]
          product_id: string
          qty: number
          reason: string
          report_no: string | null
          reported_by: string | null
          status: string
          unit: Database["public"]["Enums"]["stock_unit"]
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "damage_reports"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _lock_slip: {
        Args: { p_slip_id: string; p_version: number }
        Returns: {
          attachment_path: string | null
          attachment_removed_at: string | null
          attachment_type: string | null
          cancelled_at: string | null
          created_at: string
          created_by: string | null
          customer_name: string | null
          extra_attachment_paths: string[]
          finalized_at: string | null
          finalized_by: string | null
          id: string
          notes: string | null
          rejected_at: string | null
          rejected_by: string | null
          rejected_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          reversed_reason: string | null
          slip_no: string
          source: Database["public"]["Enums"]["slip_source"]
          status: Database["public"]["Enums"]["slip_status"]
          submitted_at: string | null
          updated_at: string
          vehicle_no: string | null
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "loading_slips"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _next_slip_no: { Args: Record<PropertyKey, never>; Returns: string }
      _require_active_godown: {
        Args: { p_godown_id: string }
        Returns: undefined
      }
      _require_admin: { Args: Record<PropertyKey, never>; Returns: undefined }
      _require_member: { Args: Record<PropertyKey, never>; Returns: undefined }
      _write_slip_items: {
        Args: { p_items: Json; p_slip_id: string }
        Returns: number
      }
      adjust_stock: {
        Args: {
          p_counted_qty: number
          p_godown_id: string
          p_product_id: string
          p_reason: string
        }
        Returns: number
      }
      admin_dashboard_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_dashboard_summary: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      approve_damage_report: {
        Args: { p_id: number; p_note?: string; p_version: number }
        Returns: Json
      }
      begin_extra_data_cleanup: {
        Args: { p_days?: number }
        Returns: {
          kind: string
          photo_paths: string[]
          record_id: number
        }[]
      }
      begin_slip_cleanup: {
        Args: { p_days?: number }
        Returns: {
          attachment_path: string
          delete_slip: boolean
          extra_paths: string[]
          slip_id: string
          slip_no: string
          status: Database["public"]["Enums"]["slip_status"]
        }[]
      }
      cancel_damage_report: {
        Args: { p_id: number; p_version: number }
        Returns: Json
      }
      cancel_slip: {
        Args: { p_slip_id: string; p_version: number }
        Returns: Json
      }
      check_duplicate_slip: {
        Args: { p_content_fingerprint: string }
        Returns: Json
      }
      clear_audit_logs: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      complete_slip_upload: {
        Args: { p_idempotency_key?: string; p_slip_id: string }
        Returns: Json
      }
      company_stock_summary: {
        Args: Record<PropertyKey, never>
        Returns: {
          company_id: string
          company_name: string
          damaged_bags: number
          damaged_boxes: number
          damaged_pieces: number
          display_bags: number
          display_boxes: number
          display_pieces: number
          low_stock: number
          physical_sqft: number
          products: number
          total_bags: number
          total_boxes: number
          total_pieces: number
        }[]
      }
      company_stock_summary_v2: {
        Args: Record<PropertyKey, never>
        Returns: {
          company_id: string
          company_name: string
          damaged_bags: number
          damaged_boxes: number
          damaged_loose_pieces: number
          damaged_pieces: number
          display_bags: number
          display_boxes: number
          display_loose_pieces: number
          display_pieces: number
          low_stock: number
          physical_bags: number
          physical_boxes: number
          physical_loose_pieces: number
          physical_pieces: number
          physical_sqft: number
          products: number
          total_bags: number
          total_boxes: number
          total_loose_pieces: number
          total_pieces: number
        }[]
      }
      create_damage_report: {
        Args: {
          p_approve?: boolean
          p_godown_id: string
          p_photo_paths?: string[]
          p_product_id: string
          p_qty: number
          p_reason: string
        }
        Returns: Json
      }
      create_slip: {
        Args: {
          p_attachment_path?: string
          p_attachment_type?: string
          p_customer_name?: string
          p_extra_paths?: string[]
          p_items: Json
          p_notes?: string
          p_submit?: boolean
          p_vehicle_no?: string
        }
        Returns: Json
      }
      current_app_role: {
        Args: Record<PropertyKey, never>
        Returns: Database["public"]["Enums"]["app_role"]
      }
      delete_audit_log_permanently: {
        Args: { p_id: number }
        Returns: Json
      }
      delete_damage_report_permanently: {
        Args: { p_id: number }
        Returns: Json
      }
      delete_damage_resolution_permanently: {
        Args: { p_id: number }
        Returns: Json
      }
      delete_display_location_permanently: {
        Args: { p_id: string }
        Returns: Json
      }
      delete_display_movement_permanently: {
        Args: { p_id: number }
        Returns: Json
      }
      delete_master_permanently: {
        Args: { p_id: string; p_type: string }
        Returns: Json
      }
      delete_product_permanently: {
        Args: { p_product_id: string }
        Returns: Json
      }
      delete_slip_permanently: {
        Args: { p_slip_id: string }
        Returns: Json
      }
      delete_stock_movement_permanently: {
        Args: { p_id: number }
        Returns: Json
      }
      finalize_slip: {
        Args: { p_slip_id: string; p_version: number }
        Returns: Json
      }
      finish_extra_data_cleanup: {
        Args: { p_cleaned_damage_ids?: number[]; p_days?: number }
        Returns: Json
      }
      finish_slip_cleanup: {
        Args: { p_days?: number; p_slip_ids: string[] }
        Returns: Json
      }
      godown_inventory_report: {
        Args: {
          p_company_id?: string
          p_godown_id?: string
          p_include_zero?: boolean
          p_limit?: number
          p_low_only?: boolean
          p_max_boxes?: number
          p_max_qty?: number
          p_min_qty?: number
          p_offset?: number
          p_q?: string
          p_size_ids?: string[]
          p_sort?: string
          p_unit?: string
        }
        Returns: {
          available_qty: number
          bags: number | null
          boxes: number | null
          category_name: string | null
          company_id: string
          company_name: string
          damaged_qty: number
          display_qty: number
          godown_id: string | null
          godown_name: string
          is_low_stock: boolean
          loose_pieces: number | null
          low_stock_threshold: number
          pieces_per_box: number | null
          product_damaged_total: number
          product_display_total: number
          product_id: string
          product_total_qty: number
          qty: number
          size_id: string
          size_label: string
          sqft: number
          sqft_per_box: number | null
          sqft_per_piece: number | null
          stock_unit: Database["public"]["Enums"]["stock_unit"]
          tile_code: string
          total_count: number
          total_pieces: number | null
        }[]
      }
      godown_stock_summary: {
        Args: {
          p_company_id?: string
          p_godown_id?: string
          p_include_zero?: boolean
          p_low_only?: boolean
          p_max_boxes?: number
          p_max_qty?: number
          p_min_qty?: number
          p_q?: string
          p_size_ids?: string[]
          p_unit?: string
        }
        Returns: Json
      }
      import_products: {
        Args: {
          p_create_missing?: boolean
          p_on_existing?: string
          p_rows: Json
        }
        Returns: Json
      }
      init_slip_upload: {
        Args: {
          p_allow_duplicate?: boolean
          p_content_fingerprint?: string
          p_customer_name?: string
          p_files: Json
          p_idempotency_key: string
          p_notes?: string
          p_slip_id: string
          p_vehicle_no?: string
        }
        Returns: Json
      }
      is_active_member: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      low_stock_alerts: {
        Args: Record<PropertyKey, never>
        Returns: {
          company_id: string
          company_name: string
          low_stock_threshold: number
          pieces_per_box: number | null
          product_id: string
          size_id: string
          size_label: string
          stock_unit: Database["public"]["Enums"]["stock_unit"]
          tile_code: string
          total_qty: number
        }[]
      }
      low_stock_report: {
        Args: {
          p_company_id?: string
          p_godown_id?: string
          p_include_non_box?: boolean
          p_include_zero?: boolean
          p_limit?: number
          p_max_boxes?: number
          p_offset?: number
          p_q?: string
          p_scope?: string
          p_size_ids?: string[]
          p_threshold_mode?: string
        }
        Returns: {
          available_bags: number | null
          available_boxes: number | null
          available_loose_pieces: number | null
          available_pieces: number | null
          available_qty: number
          company_id: string
          company_name: string
          effective_threshold_boxes: number | null
          godown_breakdown: string
          godown_id: string | null
          godown_name: string
          low_stock_threshold: number
          pieces_per_box: number | null
          product_id: string
          size_id: string
          size_label: string
          stock_unit: Database["public"]["Enums"]["stock_unit"]
          tile_code: string
          total_count: number
        }[]
      }
      mark_slip_upload_stored: {
        Args: { p_clear_missing_previews?: boolean; p_slip_id: string }
        Returns: Json
      }
      master_delete_impact: {
        Args: { p_id: string; p_type: string }
        Returns: Json
      }
      normalize_text: { Args: { t: string }; Returns: string }
      product_stock_activity_summary: {
        Args: { p_product_id: string }
        Returns: Json
      }
      product_stock_movements: {
        Args: {
          p_before_id?: number
          p_filter?: string
          p_godown_id?: string
          p_limit?: number
          p_product_id: string
        }
        Returns: {
          created_at: string
          created_by_name: string | null
          customer_name: string | null
          godown_id: string
          godown_name: string
          id: number
          kind: Database["public"]["Enums"]["movement_kind"]
          note: string | null
          qty_after: number
          qty_change: number
          slip_finalized_at: string | null
          slip_finalized_by_name: string | null
          slip_id: string | null
          slip_no: string | null
          slip_status: Database["public"]["Enums"]["slip_status"] | null
          unit: Database["public"]["Enums"]["stock_unit"]
          vehicle_no: string | null
        }[]
      }
      receive_stock: {
        Args: {
          p_godown_id: string
          p_note?: string
          p_product_id: string
          p_qty: number
          p_unit: Database["public"]["Enums"]["stock_unit"]
        }
        Returns: number
      }
      reconcile_slip_uploads: {
        Args: { p_slip_ids?: string[] }
        Returns: Json
      }
      reject_damage_report: {
        Args: { p_id: number; p_note: string; p_version: number }
        Returns: Json
      }
      reject_slip: {
        Args: { p_reason: string; p_slip_id: string; p_version: number }
        Returns: Json
      }
      resolve_damage: {
        Args: {
          p_godown_id: string
          p_kind: string
          p_note?: string
          p_product_id: string
          p_qty: number
        }
        Returns: Json
      }
      return_from_display: {
        Args: {
          p_location_id: string
          p_note?: string
          p_product_id: string
          p_qty: number
          p_to_godown_id: string
        }
        Returns: Json
      }
      reverse_slip: {
        Args: { p_reason: string; p_slip_id: string; p_version: number }
        Returns: Json
      }
      search_inventory_page: {
        Args: {
          p_company_id?: string
          p_godown_id?: string
          p_limit?: number
          p_low_only?: boolean
          p_max_boxes?: number
          p_max_qty?: number
          p_min_qty?: number
          p_offset?: number
          p_q?: string
          p_size_ids?: string[]
          p_status?: string
          p_stock_state?: string
          p_unit?: string
        }
        Returns: {
          active: boolean
          category_id: string | null
          category_name: string | null
          company_id: string
          company_name: string
          damaged_total: number
          display_total: number
          godown_damaged_qty: number | null
          godown_qty: number | null
          id: string
          image_path: string | null
          is_low_stock: boolean
          low_stock_threshold: number
          pieces_per_box: number | null
          size_id: string
          size_label: string
          sqft_per_box: number | null
          sqft_per_piece: number | null
          stock_unit: Database["public"]["Enums"]["stock_unit"]
          tile_code: string
          tile_code_norm: string
          total_count: number
          total_qty: number
        }[]
      }
      set_display_qty: {
        Args: {
          p_display_qty: number
          p_godown_id: string
          p_note?: string
          p_product_id: string
        }
        Returns: number
      }
      slip_cleanup_candidates: {
        Args: { p_days?: number }
        Returns: {
          attachment_path: string
          delete_slip: boolean
          extra_paths: string[]
          slip_id: string
          slip_no: string
          status: Database["public"]["Enums"]["slip_status"]
        }[]
      }
      slip_finalization_history: {
        Args: {
          p_admin_id?: string
          p_from_date?: string
          p_godown_id?: string
          p_limit?: number
          p_product_q?: string
          p_slip_q?: string
          p_staff_id?: string
          p_status?: string
          p_to_date?: string
        }
        Returns: {
          company_name: string | null
          created_at: string
          created_by: string | null
          created_by_name: string | null
          deducted_qty: number | null
          finalized_at: string | null
          finalized_by: string | null
          finalized_by_name: string | null
          godown_id: string | null
          godown_name: string | null
          has_attachment: boolean
          line_no: number | null
          pieces_per_box: number | null
          product_id: string | null
          qty: number | null
          qty_after: number | null
          qty_stock_unit: number | null
          size_label: string | null
          slip_id: string
          slip_no: string
          status: Database["public"]["Enums"]["slip_status"]
          stock_unit: Database["public"]["Enums"]["stock_unit"] | null
          tile_code: string | null
          unit: Database["public"]["Enums"]["stock_unit"] | null
        }[]
      }
      submit_slip: {
        Args: { p_slip_id: string; p_version: number }
        Returns: Json
      }
      to_stock_unit: {
        Args: {
          p_product_id: string
          p_qty: number
          p_unit: Database["public"]["Enums"]["stock_unit"]
        }
        Returns: number
      }
      today_slips_summary: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      transfer_stock: {
        Args: {
          p_from_godown_id: string
          p_note?: string
          p_product_id: string
          p_qty: number
          p_to_godown_id: string
          p_unit: Database["public"]["Enums"]["stock_unit"]
        }
        Returns: Json
      }
      transfer_to_display: {
        Args: {
          p_godown_id: string
          p_location_id: string
          p_note?: string
          p_product_id: string
          p_qty: number
        }
        Returns: Json
      }
      unit_setup_label: {
        Args: {
          p_ppb: number
          p_unit: Database["public"]["Enums"]["stock_unit"]
        }
        Returns: string
      }
      update_slip: {
        Args: {
          p_customer_name?: string
          p_items: Json
          p_notes?: string
          p_slip_id: string
          p_submit?: boolean
          p_vehicle_no?: string
          p_version: number
        }
        Returns: Json
      }
      update_slip_upload_state: {
        Args: {
          p_error?: string
          p_file_updates?: Json
          p_slip_id: string
          p_upload_status: Database["public"]["Enums"]["slip_upload_status"]
        }
        Returns: Json
      }
    }
    Enums: {
      app_role: "admin" | "staff"
      movement_kind:
        | "receipt"
        | "adjustment"
        | "transfer_out"
        | "transfer_in"
        | "slip_finalize"
        | "slip_reverse"
        | "import"
        | "to_display"
        | "from_display"
        | "damage"
        | "damage_repaired"
      slip_source: "manual" | "upload"
      slip_status:
        | "draft"
        | "submitted"
        | "finalized"
        | "rejected"
        | "cancelled"
        | "reversed"
        | "uploading"
      slip_upload_status:
        | "QUEUED"
        | "UPLOADING"
        | "STORED"
        | "REGISTERED"
        | "COMPLETED"
        | "FAILED"
        | "PAUSED"
        | "NEEDS_ATTENTION"
      stock_unit: "piece" | "sqft" | "box" | "bag"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "staff"],
      movement_kind: [
        "receipt",
        "adjustment",
        "transfer_out",
        "transfer_in",
        "slip_finalize",
        "slip_reverse",
        "import",
        "to_display",
        "from_display",
        "damage",
        "damage_repaired",
      ],
      slip_source: ["manual", "upload"],
      slip_status: [
        "draft",
        "submitted",
        "finalized",
        "rejected",
        "cancelled",
        "reversed",
        "uploading",
      ],
      slip_upload_status: [
        "QUEUED",
        "UPLOADING",
        "STORED",
        "REGISTERED",
        "COMPLETED",
        "FAILED",
        "PAUSED",
        "NEEDS_ATTENTION",
      ],
      stock_unit: ["piece", "sqft", "box", "bag"],
    },
  },
} as const
