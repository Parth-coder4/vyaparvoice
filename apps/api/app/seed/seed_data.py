import hashlib
import json
import os
import sqlite3
from typing import Any, Dict, List, Optional
from apps.api.app.core.config import settings
from apps.api.app.core.database import init_sqlite_sync_conn
from apps.api.app.core.migrations import apply_migrations_sync

DEFAULT_DEMO_DATE = "2026-11-23"
DEFAULT_DEMO_SHOP_ID = "demo-shop"
STORE_1_ID = "STORE-001"
STORE_1_NAME = "Shree Ganesh Retail and Medical"
STORE_1_CITY = "Jaipur"
STORE_1_DEVICE_KEY = "EDL-POS-JAIPUR-04"
DEFAULT_OFFLINE_PIN = "1234"


def hash_pin(pin: str) -> str:
    """Deterministic SHA-256 hash for offline counter PIN."""
    return hashlib.sha256(pin.encode("utf-8")).hexdigest()


def compute_genesis_hash(store_id: str) -> str:
    """Computes deterministic genesis prev_hash per store."""
    return hashlib.sha256(f"GENESIS:{store_id}".encode("utf-8")).hexdigest()


def compute_event_hash(prev_hash: str, event_id: str, event_type: str, payload_json: str, created_at: str) -> str:
    """Compute SHA-256 event hash matching ledger event verification."""
    raw = f"{prev_hash}|{event_id}|{event_type}|{payload_json}|{created_at}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _get_starter_skus_data() -> List[Dict[str, Any]]:
    """Returns the 24 domain-accurate starter SKUs across Kirana, Medical, and Electrical."""
    return [
            # --- KIRANA MODE ---
            {
                "id": "SKU-KIR-001",
                "mode": "kirana",
                "name": "Nariyal Tel (20 wala pack)",
                "hinglish_aliases": ["20 wala nariyal tel", "nariyal tel chhota", "parachute coconut oil 20", "chhota tel"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pkt",
                "pack_unit": "peti",
                "pack_size": 24.0,
                "mrp_paise": 2000,
                "price_basis_qty": 1,
                "cost_paise": 1600,
                "gst_rate_bps": 500,
                "warranty_months": 0,
                "barcode": "8901088012015",
                "reorder_level": 20.0,
                "velocity_score": 85,
                "stock_base_qty": 72.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-KIR-01", "batch_no": "NT-2610", "expiry_date": "2027-10-31", "qty_base": 72.0, "mrp_paise": 2000, "distributor_name": "Mahalaxmi Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-KIR-002",
                "mode": "kirana",
                "name": "Chini (Loose)",
                "hinglish_aliases": ["chini", "sugar", "sakkar", "paav chini", "adha kilo chini", "loose sugar"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "g",
                "pack_unit": "kg",
                "pack_size": 1000.0,
                "mrp_paise": 29600, # 29600 paise per 1000 g (Rs 296/kg)
                "price_basis_qty": 1000,
                "cost_paise": 25600,
                "gst_rate_bps": 0,
                "warranty_months": 0,
                "barcode": "8901000000021",
                "reorder_level": 10000.0, # 10 kg
                "velocity_score": 98,
                "stock_base_qty": 85000.0, # 85 kg
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-KIR-02", "batch_no": "CH-2611", "expiry_date": "2027-11-20", "qty_base": 85000.0, "mrp_paise": 29600, "distributor_name": "Mahalaxmi Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-KIR-003",
                "mode": "kirana",
                "name": "Aashirvaad Shudh Chakki Atta 5kg",
                "hinglish_aliases": ["aashirvaad atta 5kg", "atta paanch kilo", "aashirvaad wheat flour 5kg"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pkt",
                "pack_unit": "peti",
                "pack_size": 6.0,
                "mrp_paise": 24500, # Rs 245
                "price_basis_qty": 1,
                "cost_paise": 21500,
                "gst_rate_bps": 0,
                "warranty_months": 0,
                "barcode": "8901725121111",
                "reorder_level": 10.0, # Low stock! (stock is 4 pkts)
                "velocity_score": 90,
                "stock_base_qty": 4.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-KIR-03", "batch_no": "AA-2611A", "expiry_date": "2027-04-30", "qty_base": 4.0, "mrp_paise": 24500, "distributor_name": "Mahalaxmi Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-KIR-004",
                "mode": "kirana",
                "name": "Fortune Premium Kachi Ghani Sarso Tel 1L",
                "hinglish_aliases": ["sarso tel 1l", "sarson oil 1 litre", "mustard oil 1l", "fortune sarso tel"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "L",
                "pack_unit": "peti",
                "pack_size": 12.0, # peti = 12
                "mrp_paise": 15500, # Rs 155
                "price_basis_qty": 1,
                "cost_paise": 13800,
                "gst_rate_bps": 500,
                "warranty_months": 0,
                "barcode": "8906007281234",
                "reorder_level": 24.0,
                "velocity_score": 88,
                "stock_base_qty": 36.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-KIR-04", "batch_no": "ST-991", "expiry_date": "2027-09-30", "qty_base": 36.0, "mrp_paise": 15500, "distributor_name": "Mahalaxmi Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-KIR-005",
                "mode": "kirana",
                "name": "Parle-G Gold Biscuits 80g",
                "hinglish_aliases": ["parle g", "parle-g 80g", "parle biscuit", "parle g packet"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pkt",
                "pack_unit": "peti",
                "pack_size": 24.0, # peti = 24
                "mrp_paise": 1000, # Rs 10
                "price_basis_qty": 1,
                "cost_paise": 820,
                "gst_rate_bps": 1800,
                "warranty_months": 0,
                "barcode": "8901719101010",
                "reorder_level": 48.0,
                "velocity_score": 95,
                "stock_base_qty": 192.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-KIR-05", "batch_no": "PG-2609", "expiry_date": "2027-05-31", "qty_base": 192.0, "mrp_paise": 1000, "distributor_name": "Mahalaxmi Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-KIR-006",
                "mode": "kirana",
                "name": "Tata Salt Iodized 1kg",
                "hinglish_aliases": ["tata namak", "tata salt", "namak ek kilo", "desh ka namak"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pkt",
                "pack_unit": "peti",
                "pack_size": 25.0,
                "mrp_paise": 2800,
                "price_basis_qty": 1,
                "cost_paise": 2400,
                "gst_rate_bps": 0,
                "warranty_months": 0,
                "barcode": "8901030010014",
                "reorder_level": 25.0,
                "velocity_score": 92,
                "stock_base_qty": 75.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-KIR-06", "batch_no": "TS-2610", "expiry_date": "2028-10-31", "qty_base": 75.0, "mrp_paise": 2800, "distributor_name": "Mahalaxmi Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-KIR-007",
                "mode": "kirana",
                "name": "Red Label Tea 250g",
                "hinglish_aliases": ["red label chai", "chai patti 250g", "brooke bond red label", "chai"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pkt",
                "pack_unit": "peti",
                "pack_size": 20.0,
                "mrp_paise": 14000,
                "price_basis_qty": 1,
                "cost_paise": 12200,
                "gst_rate_bps": 500,
                "warranty_months": 0,
                "barcode": "8901030383125",
                "reorder_level": 15.0,
                "velocity_score": 84,
                "stock_base_qty": 40.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-KIR-07", "batch_no": "RL-2608", "expiry_date": "2027-08-31", "qty_base": 40.0, "mrp_paise": 14000, "distributor_name": "Mahalaxmi Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-KIR-008",
                "mode": "kirana",
                "name": "Maggi 2-Minute Noodles 70g",
                "hinglish_aliases": ["maggi", "maggi noodles", "chhoti maggi", "maggi 14 rupaye"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pkt",
                "pack_unit": "peti",
                "pack_size": 96.0,
                "mrp_paise": 1400,
                "price_basis_qty": 1,
                "cost_paise": 1200,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901058852378",
                "reorder_level": 50.0,
                "velocity_score": 96,
                "stock_base_qty": 120.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-KIR-08", "batch_no": "MG-2611", "expiry_date": "2027-07-31", "qty_base": 120.0, "mrp_paise": 1400, "distributor_name": "Mahalaxmi Distributors", "returned_flag": 0}
                ]
            },

            # --- MEDICAL MODE ---
            {
                "id": "SKU-MED-001",
                "mode": "medical",
                "name": "Dolo 650 Tablet",
                "hinglish_aliases": ["dolo 650", "dolo tablet", "paracetamol dolo", "bukhar ki goli dolo"],
                "salt_name": "Paracetamol 650mg",
                "schedule_class": "OTC",
                "base_unit": "tab",
                "pack_unit": "strip",
                "pack_size": 15.0,
                "mrp_paise": 340, # Rs 34 per strip => ~Rs 3.40 / tab (Rs 340 paise)
                "price_basis_qty": 1,
                "cost_paise": 260,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901117106501",
                "reorder_level": 30.0,
                "velocity_score": 99,
                "stock_base_qty": 0.0, # OUT OF STOCK (C4 constraint)
                "strength": "650mg",
                "dosage_form": "tablet",
                "is_perishable": 0,
                "batches": []
            },
            {
                "id": "SKU-MED-002",
                "mode": "medical",
                "name": "Calpol 650 Tablet",
                "hinglish_aliases": ["calpol 650", "calpol tablet", "paracetamol calpol", "calpol bukhar"],
                "salt_name": "Paracetamol 650mg",
                "schedule_class": "OTC",
                "base_unit": "tab",
                "pack_unit": "strip",
                "pack_size": 10.0,
                "mrp_paise": 320, # Rs 32 per strip => Rs 3.20 / tab (320 paise)
                "price_basis_qty": 1,
                "cost_paise": 240,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901117106518",
                "reorder_level": 150.0, # 15 strips = 150 tabs (stock is 120 tabs, low stock!)
                "velocity_score": 94,
                "stock_base_qty": 120.0, # 12 strips = 120 tabs in stock (C4 constraint)
                "strength": "650mg",
                "dosage_form": "tablet",
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-MED-02", "batch_no": "CAL-901", "expiry_date": "2027-10-31", "qty_base": 120.0, "mrp_paise": 320, "distributor_name": "Rajasthan Pharma Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-MED-003",
                "mode": "medical",
                "name": "Augmentin 625 Duo Tablet",
                "hinglish_aliases": ["augmentin 625 duo", "augmentin 625", "augmentin", "amoxyclav 625"],
                "salt_name": "Amoxicillin and Potassium Clavulanate",
                "schedule_class": "H", # Schedule H (C4 constraint)
                "base_unit": "tab",
                "pack_unit": "strip",
                "pack_size": 10.0,
                "mrp_paise": 2010, # Rs 20.10 / tab (2010 paise)
                "price_basis_qty": 1,
                "cost_paise": 1650,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901117206256",
                "reorder_level": 20.0,
                "velocity_score": 87,
                "stock_base_qty": 40.0, # 4 strips = 40 tabs
                "strength": "625mg",
                "dosage_form": "tablet",
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-MED-03", "batch_no": "AUG-2409", "expiry_date": "2027-08-31", "qty_base": 40.0, "mrp_paise": 2010, "distributor_name": "Rajasthan Pharma Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-MED-004",
                "mode": "medical",
                "name": "Azithral 500 Tablet",
                "hinglish_aliases": ["azithral 500", "azithromycin 500", "azithral"],
                "salt_name": "Azithromycin 500mg",
                "schedule_class": "H",
                "base_unit": "tab",
                "pack_unit": "strip",
                "pack_size": 5.0,
                "mrp_paise": 2400, # Rs 120 per strip => Rs 24.00 / tab (2400 paise)
                "price_basis_qty": 1,
                "cost_paise": 1900,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901117305003",
                "reorder_level": 15.0,
                "velocity_score": 82,
                "stock_base_qty": 25.0,
                "strength": "500mg",
                "dosage_form": "tablet",
                "is_perishable": 0,
                "batches": [
                    # Exp 2026-12-11 -> Exactly 18 days from 2026-11-23!
                    {"id": "BAT-MED-04", "batch_no": "AZ-42", "expiry_date": "2026-12-11", "qty_base": 25.0, "mrp_paise": 2400, "distributor_name": "Rajasthan Pharma Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-MED-005",
                "mode": "medical",
                "name": "Amoxicillin 250 DT Tablet",
                "hinglish_aliases": ["amoxicillin 250 dt", "amoxicillin dispersible", "amox 250"],
                "salt_name": "Amoxicillin 250mg Dispersible",
                "schedule_class": "H",
                "base_unit": "tab",
                "pack_unit": "strip",
                "pack_size": 10.0,
                "mrp_paise": 850, # Rs 85 per strip => Rs 8.50 / tab (850 paise)
                "price_basis_qty": 1,
                "cost_paise": 680,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901117402504",
                "reorder_level": 20.0,
                "velocity_score": 79,
                "stock_base_qty": 50.0,
                "strength": "250mg",
                "dosage_form": "dispersible_tablet",
                "is_perishable": 0,
                "batches": [
                    # Exp 2026-12-19 -> Exactly 26 days from 2026-11-23!
                    {"id": "BAT-MED-05", "batch_no": "AMX-11", "expiry_date": "2026-12-19", "qty_base": 50.0, "mrp_paise": 850, "distributor_name": "Rajasthan Pharma Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-MED-006",
                "mode": "medical",
                "name": "Combiflam Tablet",
                "hinglish_aliases": ["combiflam", "combiflam goli", "pain killer combiflam", "dard ki goli"],
                "salt_name": "Ibuprofen 400mg + Paracetamol 325mg",
                "schedule_class": "OTC",
                "base_unit": "tab",
                "pack_unit": "strip",
                "pack_size": 20.0,
                "mrp_paise": 250,
                "price_basis_qty": 1,
                "cost_paise": 195,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901117500200",
                "reorder_level": 40.0,
                "velocity_score": 91,
                "stock_base_qty": 80.0,
                "strength": "400mg+325mg",
                "dosage_form": "tablet",
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-MED-06", "batch_no": "CB-881", "expiry_date": "2027-11-30", "qty_base": 80.0, "mrp_paise": 250, "distributor_name": "Rajasthan Pharma Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-MED-007",
                "mode": "medical",
                "name": "Pan 40 Tablet",
                "hinglish_aliases": ["pan 40", "pantoprazole 40", "gas ki goli pan 40", "pan d"],
                "salt_name": "Pantoprazole 40mg",
                "schedule_class": "H",
                "base_unit": "tab",
                "pack_unit": "strip",
                "pack_size": 15.0,
                "mrp_paise": 1050,
                "price_basis_qty": 1,
                "cost_paise": 820,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901117604007",
                "reorder_level": 30.0,
                "velocity_score": 89,
                "stock_base_qty": 60.0,
                "strength": "40mg",
                "dosage_form": "tablet",
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-MED-07", "batch_no": "PAN-712", "expiry_date": "2027-09-30", "qty_base": 60.0, "mrp_paise": 1050, "distributor_name": "Rajasthan Pharma Distributors", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-MED-008",
                "mode": "medical",
                "name": "Cetirizine 10mg Tablet",
                "hinglish_aliases": ["cetirizine", "alerid", "zukham ki goli", "cetzine"],
                "salt_name": "Cetirizine Hydrochloride 10mg",
                "schedule_class": "OTC",
                "base_unit": "tab",
                "pack_unit": "strip",
                "pack_size": 10.0,
                "mrp_paise": 220,
                "price_basis_qty": 1,
                "cost_paise": 150,
                "gst_rate_bps": 1200,
                "warranty_months": 0,
                "barcode": "8901117700105",
                "reorder_level": 20.0,
                "velocity_score": 86,
                "stock_base_qty": 70.0,
                "strength": "10mg",
                "dosage_form": "tablet",
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-MED-08", "batch_no": "CET-332", "expiry_date": "2027-12-31", "qty_base": 70.0, "mrp_paise": 220, "distributor_name": "Rajasthan Pharma Distributors", "returned_flag": 0}
                ]
            },

            # --- ELECTRICAL MODE ---
            {
                "id": "SKU-ELE-001",
                "mode": "electrical",
                "name": "Finolex 2.5 sq mm FR PVC Insulated Wire (Red)",
                "hinglish_aliases": ["finolex 2.5mm wire", "dhai mm wire finolex", "2.5 mm tar", "finolex red wire"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "m", # base unit meter
                "pack_unit": "coil",
                "pack_size": 90.0, # 90m coil
                "mrp_paise": 3600, # Rs 36 per meter (3600 paise) => Rs 3240 / coil
                "price_basis_qty": 1,
                "cost_paise": 3100,
                "gst_rate_bps": 1800,
                "warranty_months": 24, # 24 months warranty
                "barcode": "8902123450012",
                "reorder_level": 180.0,
                "velocity_score": 89,
                "stock_base_qty": 450.0, # 5 coils = 450 meters
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-ELE-01", "batch_no": "FN-2610", "expiry_date": "2031-10-31", "qty_base": 450.0, "mrp_paise": 3600, "distributor_name": "Jaipur Electrical Agency", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-ELE-002",
                "mode": "electrical",
                "name": "Havells 16A Single Pole C-Curve MCB",
                "hinglish_aliases": ["havells 16a mcb", "solah amp mcb", "16 amp havells", "havells mcb 16 amp"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pcs",
                "pack_unit": "pcs",
                "pack_size": 1.0,
                "mrp_paise": 19500, # Rs 195
                "price_basis_qty": 1,
                "cost_paise": 15500,
                "gst_rate_bps": 1800,
                "warranty_months": 24,
                "barcode": "8902123450166",
                "reorder_level": 8.0, # Low stock (stock is 2 pcs)
                "velocity_score": 85,
                "stock_base_qty": 2.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-ELE-02", "batch_no": "HV-16A-26", "expiry_date": "2031-12-31", "qty_base": 2.0, "mrp_paise": 19500, "distributor_name": "Jaipur Electrical Agency", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-ELE-003",
                "mode": "electrical",
                "name": "Havells 32A Single Pole C-Curve MCB",
                "hinglish_aliases": ["havells 32a mcb", "battis amp mcb", "32 amp havells", "havells mcb 32 amp"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pcs",
                "pack_unit": "pcs",
                "pack_size": 1.0,
                "mrp_paise": 24500, # Rs 245
                "price_basis_qty": 1,
                "cost_paise": 19500,
                "gst_rate_bps": 1800,
                "warranty_months": 24,
                "barcode": "8902123450326",
                "reorder_level": 5.0,
                "velocity_score": 78,
                "stock_base_qty": 14.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-ELE-03", "batch_no": "HV-32A-26", "expiry_date": "2031-12-31", "qty_base": 14.0, "mrp_paise": 24500, "distributor_name": "Jaipur Electrical Agency", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-ELE-004",
                "mode": "electrical",
                "name": "Philips Stellar 9W LED Bulb B22 Cool Day Light",
                "hinglish_aliases": ["philips 9w led bulb", "9 watt bulb", "philips bulb", "led bulb b22"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pcs",
                "pack_unit": "peti",
                "pack_size": 20.0,
                "mrp_paise": 11000, # Rs 110
                "price_basis_qty": 1,
                "cost_paise": 8500,
                "gst_rate_bps": 1800,
                "warranty_months": 12,
                "barcode": "8902123450099",
                "reorder_level": 15.0,
                "velocity_score": 93,
                "stock_base_qty": 45.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-ELE-04", "batch_no": "PH-9W-26", "expiry_date": "2029-12-31", "qty_base": 45.0, "mrp_paise": 11000, "distributor_name": "Jaipur Electrical Agency", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-ELE-005",
                "mode": "electrical",
                "name": "Anchor Roma 6A 1-Way Modular Switch",
                "hinglish_aliases": ["anchor switch", "roma switch", "6 amp switch", "modular switch"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pcs",
                "pack_unit": "peti",
                "pack_size": 20.0,
                "mrp_paise": 3800, # Rs 38
                "price_basis_qty": 1,
                "cost_paise": 2800,
                "gst_rate_bps": 1800,
                "warranty_months": 60,
                "barcode": "8902123450601",
                "reorder_level": 25.0,
                "velocity_score": 87,
                "stock_base_qty": 80.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-ELE-05", "batch_no": "AR-6A-26", "expiry_date": "2032-12-31", "qty_base": 80.0, "mrp_paise": 3800, "distributor_name": "Jaipur Electrical Agency", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-ELE-006",
                "mode": "electrical",
                "name": "Anchor Roma 16A 6-Pin Modular Socket",
                "hinglish_aliases": ["anchor socket", "roma socket", "16 amp socket", "power socket"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pcs",
                "pack_unit": "peti",
                "pack_size": 10.0,
                "mrp_paise": 11500, # Rs 115
                "price_basis_qty": 1,
                "cost_paise": 8900,
                "gst_rate_bps": 1800,
                "warranty_months": 60,
                "barcode": "8902123451608",
                "reorder_level": 15.0,
                "velocity_score": 81,
                "stock_base_qty": 35.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-ELE-06", "batch_no": "AR-16S-26", "expiry_date": "2032-12-31", "qty_base": 35.0, "mrp_paise": 11500, "distributor_name": "Jaipur Electrical Agency", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-ELE-007",
                "mode": "electrical",
                "name": "Finolex 1.5 sq mm FR PVC Insulated Wire (Blue)",
                "hinglish_aliases": ["finolex 1.5mm wire", "dedh mm wire finolex", "1.5 mm tar", "finolex blue wire"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "m",
                "pack_unit": "coil",
                "pack_size": 90.0,
                "mrp_paise": 2400, # Rs 24 / m
                "price_basis_qty": 1,
                "cost_paise": 1950,
                "gst_rate_bps": 1800,
                "warranty_months": 24,
                "barcode": "8902123450015",
                "reorder_level": 180.0,
                "velocity_score": 85,
                "stock_base_qty": 360.0, # 4 coils
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-ELE-07", "batch_no": "FN-15-26", "expiry_date": "2031-10-31", "qty_base": 360.0, "mrp_paise": 2400, "distributor_name": "Jaipur Electrical Agency", "returned_flag": 0}
                ]
            },
            {
                "id": "SKU-ELE-008",
                "mode": "electrical",
                "name": "Crompton HighBreeze 1200mm Ceiling Fan (Brown)",
                "hinglish_aliases": ["crompton pankha", "ceiling fan", "crompton fan 1200mm", "pankha"],
                "salt_name": None,
                "schedule_class": "NONE",
                "base_unit": "pcs",
                "pack_unit": "pcs",
                "pack_size": 1.0,
                "mrp_paise": 225000, # Rs 2250
                "price_basis_qty": 1,
                "cost_paise": 182000,
                "gst_rate_bps": 1800,
                "warranty_months": 24,
                "barcode": "8902123451202",
                "reorder_level": 4.0,
                "velocity_score": 75,
                "stock_base_qty": 8.0,
                "strength": None,
                "dosage_form": None,
                "is_perishable": 0,
                "batches": [
                    {"id": "BAT-ELE-08", "batch_no": "CR-FAN-26", "expiry_date": "2033-12-31", "qty_base": 8.0, "mrp_paise": 225000, "distributor_name": "Jaipur Electrical Agency", "returned_flag": 0}
                ]
            }
        ]


def _prefix_for_shop(shop_id: str, entity_id: str) -> str:
    """Produces globally unique PKs per shop while preserving legacy IDs for STORE-001."""
    if shop_id == STORE_1_ID:
        return entity_id
    return f"{shop_id}-{entity_id}"


async def seed_sample_catalog_for_shop(
    shop_id: str,
    conn: Optional[Any] = None,
    db_path: Optional[str] = None,
    store_mode: Optional[str] = None,
) -> int:
    """
    Async helper used during onboarding when `seed_sample_catalog=True`.
    Seeds starter SKUs and batches strictly scoped to `shop_id` (portable SQLite & Postgres).
    Uses prefixed PKs when `shop_id != 'STORE-001'` so multiple shops never collide.
    Returns number of SKUs processed.
    """
    from datetime import datetime, timezone

    skus_data = _get_starter_skus_data()
    now_iso = datetime.now(timezone.utc).isoformat()
    owns_conn = conn is None

    if owns_conn:
        from apps.api.app.core.db import get_async_db_conn
        async with get_async_db_conn() as owned_conn:
            count = await _insert_starter_catalog_async(owned_conn, shop_id, skus_data, now_iso)
            await owned_conn.commit()
            return count

    return await _insert_starter_catalog_async(conn, shop_id, skus_data, now_iso)


async def _insert_starter_catalog_async(
    conn: Any,
    shop_id: str,
    skus_data: List[Dict[str, Any]],
    now_iso: str,
) -> int:
    """Inserts starter SKUs + batches strictly scoped to `shop_id` (idempotent)."""
    is_pg = bool(getattr(conn, "is_postgres", False))
    # Ensure mirror `stores` row exists for legacy FK integrity
    await conn.execute(
        """
        INSERT INTO stores (id, shop_name, city, active_mode, token_version, created_at)
        VALUES (?, '', '', 'kirana', 1, ?)
        ON CONFLICT (id) DO NOTHING
        """,
        (shop_id, now_iso),
    )

    for s in skus_data:
        sku_pk = _prefix_for_shop(shop_id, s["id"])
        perishable_val: Any = bool(s.get("is_perishable", 0)) if is_pg else s.get("is_perishable", 0)
        await conn.execute(
            """
            INSERT INTO skus (
                id, store_id, shop_id, mode, name, hinglish_aliases_json, salt_name,
                schedule_class, base_unit, pack_unit, pack_size, mrp_paise,
                price_basis_qty, cost_paise, gst_rate_bps, warranty_months, barcode,
                reorder_level, velocity_score, stock_base_qty,
                strength, dosage_form, is_perishable
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO NOTHING
            """,
            (
                sku_pk,
                shop_id,
                shop_id,
                s["mode"],
                s["name"],
                json.dumps(s["hinglish_aliases"]),
                s["salt_name"],
                s["schedule_class"],
                s["base_unit"],
                s["pack_unit"],
                s["pack_size"],
                s["mrp_paise"],
                s.get("price_basis_qty", 1),
                s["cost_paise"],
                s["gst_rate_bps"],
                s["warranty_months"],
                s["barcode"],
                s["reorder_level"],
                s["velocity_score"],
                s["stock_base_qty"],
                s.get("strength"),
                s.get("dosage_form"),
                perishable_val,
            ),
        )

        for b in s["batches"]:
            batch_pk = _prefix_for_shop(shop_id, b["id"])
            returned_val: Any = bool(b["returned_flag"]) if is_pg else b["returned_flag"]
            await conn.execute(
                """
                INSERT INTO sku_batches (
                    id, sku_id, shop_id, batch_no, expiry_date, qty_base,
                    mrp_paise, distributor_name, returned_flag, returned_qty
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO NOTHING
                """,
                (
                    batch_pk,
                    sku_pk,
                    shop_id,
                    b["batch_no"],
                    b["expiry_date"],
                    b["qty_base"],
                    b["mrp_paise"],
                    b["distributor_name"],
                    returned_val,
                    b.get("returned_qty", 0.0),
                ),
            )

    return len(skus_data)


def seed_database(
    db_path: Optional[str] = None,
    force_reseed: bool = False,
    shop_id: str = DEFAULT_DEMO_SHOP_ID,
) -> None:
    """
    Seeds SQLite database with Store #1, 24+ domain accurate SKUs,
    Khata customers (including Raju Sharma), batches, and genesis ledger events.
    Anchored to 2026-11-23. Idempotent.

    When called with a custom `shop_id` (not `'demo-shop'` / `'STORE-001'`), seeds
    starter SKUs and batches strictly into that `shop_id` using prefixed PKs.
    """
    target_path = db_path or settings.SQLITE_DB_PATH
    if force_reseed and os.path.exists(target_path):
        for ext in ("", "-wal", "-shm"):
            p = target_path + ext if ext else target_path
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass

    conn = init_sqlite_sync_conn(db_path)
    try:
        # Initialize schema if tables don't exist
        schema_path = os.path.join(os.path.dirname(os.path.dirname(__file__)), "models", "schema.sql")
        if os.path.exists(schema_path):
            with open(schema_path, "r", encoding="utf-8") as f:
                conn.executescript(f.read())

        apply_migrations_sync(conn)

        cur = conn.cursor()
        ref_date = settings.DEMO_REFERENCE_DATE or DEFAULT_DEMO_DATE
        skus_data = _get_starter_skus_data()

        # Custom shop_id path: seed ONLY starter SKUs/batches scoped to that shop_id
        if shop_id and shop_id not in (DEFAULT_DEMO_SHOP_ID, STORE_1_ID):
            cur.execute(
                """
                INSERT INTO shops (
                    id, owner_auth_id, email, shop_name, store_mode,
                    onboarding_completed, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'kirana', 0, ?, ?)
                ON CONFLICT (id) DO NOTHING
                """,
                (shop_id, f"seed:{shop_id}", f"{shop_id}@seed.local", None, f"{ref_date}T08:00:00Z", f"{ref_date}T08:00:00Z"),
            )
            cur.execute(
                """
                INSERT INTO stores (id, shop_name, city, active_mode, token_version, created_at)
                VALUES (?, '', '', 'kirana', 1, ?)
                ON CONFLICT (id) DO NOTHING
                """,
                (shop_id, f"{ref_date}T08:00:00Z"),
            )
            for s in skus_data:
                sku_pk = _prefix_for_shop(shop_id, s["id"])
                cur.execute(
                    """
                    INSERT INTO skus (
                        id, store_id, shop_id, mode, name, hinglish_aliases_json, salt_name,
                        schedule_class, base_unit, pack_unit, pack_size, mrp_paise,
                        price_basis_qty, cost_paise, gst_rate_bps, warranty_months, barcode,
                        reorder_level, velocity_score, stock_base_qty,
                        strength, dosage_form, is_perishable
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        sku_pk, shop_id, shop_id, s["mode"], s["name"],
                        json.dumps(s["hinglish_aliases"]), s["salt_name"], s["schedule_class"],
                        s["base_unit"], s["pack_unit"], s["pack_size"], s["mrp_paise"],
                        s.get("price_basis_qty", 1), s["cost_paise"], s["gst_rate_bps"],
                        s["warranty_months"], s["barcode"], s["reorder_level"],
                        s["velocity_score"], s["stock_base_qty"], s.get("strength"),
                        s.get("dosage_form"), s.get("is_perishable", 0),
                    ),
                )
                for b in s["batches"]:
                    batch_pk = _prefix_for_shop(shop_id, b["id"])
                    cur.execute(
                        """
                        INSERT INTO sku_batches (
                            id, sku_id, shop_id, batch_no, expiry_date, qty_base,
                            mrp_paise, distributor_name, returned_flag, returned_qty
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            batch_pk, sku_pk, shop_id, b["batch_no"], b["expiry_date"],
                            b["qty_base"], b["mrp_paise"], b["distributor_name"],
                            b["returned_flag"], b.get("returned_qty", 0.0),
                        ),
                    )
            conn.commit()
            return

        # Default legacy Store #1 seed (keeps all existing tests 100% compatible)
        cur.execute("SELECT COUNT(*) FROM stores WHERE id = ?", (STORE_1_ID,))
        store_exists = cur.fetchone()[0] > 0
        if store_exists:
            return

        pin_hash_val = hash_pin(DEFAULT_OFFLINE_PIN)

        # Ensure STORE-001 exists in `shops` table for shop_id FK parity
        cur.execute(
            """
            INSERT INTO shops (
                id, owner_auth_id, email, shop_name, shop_phone, store_mode,
                onboarding_completed, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'kirana', 1, ?, ?)
            ON CONFLICT (id) DO NOTHING
            """,
            (
                STORE_1_ID,
                f"legacy:{STORE_1_ID}",
                "store001@vyaparvoice.local",
                STORE_1_NAME,
                "9829012345",
                f"{ref_date}T08:00:00Z",
                f"{ref_date}T08:00:00Z",
            ),
        )

        # 1. Seed Store #1
        cur.execute(
            """
            INSERT INTO stores (
                id, shop_name, city, owner_phone, device_key, pin_hash,
                active_mode, gstin, fssai_no, drug_license_no, bis_id,
                bt_printer_enabled, bt_scale_enabled, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                STORE_1_ID,
                STORE_1_NAME,
                STORE_1_CITY,
                "9829012345",
                STORE_1_DEVICE_KEY,
                pin_hash_val,
                "kirana",
                "08ABCDE1234F1Z5",
                "12214024000123",
                "RAJ-JPR-2024-D104",
                "CM/L-8200145290",
                1,
                1,
                f"{ref_date}T08:00:00Z"
            )
        )

        # 2. Seed Demo OTP Challenge
        cur.execute(
            """
            INSERT OR REPLACE INTO otp_challenges (phone, otp_hash, channel, expires_at, verified)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                "9829012345",
                hash_pin("1234"),
                "whatsapp",
                f"{ref_date}T23:59:59Z",
                1
            )
        )

        for s in skus_data:
            cur.execute(
                """
                INSERT INTO skus (
                    id, store_id, shop_id, mode, name, hinglish_aliases_json, salt_name,
                    schedule_class, base_unit, pack_unit, pack_size, mrp_paise,
                    price_basis_qty, cost_paise, gst_rate_bps, warranty_months, barcode,
                    reorder_level, velocity_score, stock_base_qty,
                    strength, dosage_form, is_perishable
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    s["id"],
                    STORE_1_ID,
                    STORE_1_ID,
                    s["mode"],
                    s["name"],
                    json.dumps(s["hinglish_aliases"]),
                    s["salt_name"],
                    s["schedule_class"],
                    s["base_unit"],
                    s["pack_unit"],
                    s["pack_size"],
                    s["mrp_paise"],
                    s.get("price_basis_qty", 1),
                    s["cost_paise"],
                    s["gst_rate_bps"],
                    s["warranty_months"],
                    s["barcode"],
                    s["reorder_level"],
                    s["velocity_score"],
                    s["stock_base_qty"],
                    s.get("strength"),
                    s.get("dosage_form"),
                    s.get("is_perishable", 0),
                )
            )

            for b in s["batches"]:
                cur.execute(
                    """
                    INSERT INTO sku_batches (
                        id, sku_id, shop_id, batch_no, expiry_date, qty_base, mrp_paise, distributor_name, returned_flag, returned_qty
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        b["id"],
                        s["id"],
                        STORE_1_ID,
                        b["batch_no"],
                        b["expiry_date"],
                        b["qty_base"],
                        b["mrp_paise"],
                        b["distributor_name"],
                        b["returned_flag"],
                        b.get("returned_qty", 0.0),
                    )
                )

        # 4. Seed Khata Customers (Jaipur locals)
        # Requirement 4: "Raju Sharma" with exact starting balance 24600 paise (Rs 246.00) plus 4+ other customers
        customers = [
            {
                "id": "CUST-JPR-001",
                "name": "Raju Sharma",
                "phone": "9829123401",
                "balance_paise": 24600, # Rs 246.00
                "last_tx_at": f"{ref_date}T07:30:00Z"
            },
            {
                "id": "CUST-JPR-002",
                "name": "Mukesh Meena",
                "phone": "9829123402",
                "balance_paise": 115000, # Rs 1150.00
                "last_tx_at": f"{ref_date}T06:45:00Z"
            },
            {
                "id": "CUST-JPR-003",
                "name": "Anita Verma",
                "phone": "9829123403",
                "balance_paise": 45000, # Rs 450.00
                "last_tx_at": f"{ref_date}T07:15:00Z"
            },
            {
                "id": "CUST-JPR-004",
                "name": "Sunil Saini",
                "phone": "9829123404",
                "balance_paise": 82000, # Rs 820.00
                "last_tx_at": f"{ref_date}T06:30:00Z"
            },
            {
                "id": "CUST-JPR-005",
                "name": "Pooja Khandelwal",
                "phone": "9829123405",
                "balance_paise": 0,
                "last_tx_at": f"{ref_date}T05:00:00Z"
            }
        ]

        for c in customers:
            cur.execute(
                """
                INSERT INTO khata_customers (id, store_id, shop_id, name, phone, balance_paise, last_tx_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (c["id"], STORE_1_ID, STORE_1_ID, c["name"], c["phone"], c["balance_paise"], c["last_tx_at"])
            )

        # 5. Seed Genesis Ledger Event with valid SHA-256 hash chaining (Legacy hash_version = 1)
        # Genesis event: SYSTEM INIT / GENESIS_LEDGER with per-store genesis hash
        genesis_prev_hash = compute_genesis_hash(STORE_1_ID)
        genesis_event_id = "EVT-GENESIS-001"
        genesis_type = "STOCK_IN_MANUAL"
        genesis_payload = json.dumps({
            "action": "STORE_GENESIS_SEED",
            "anchor_date": ref_date,
            "customer_count": len(customers),
            "raju_sharma_balance_paise": 24600,
            "sku_count": len(skus_data),
            "store_id": STORE_1_ID
        }, sort_keys=True)
        genesis_created_at = f"{ref_date}T08:00:00Z"
        genesis_hash = compute_event_hash(
            genesis_prev_hash,
            genesis_event_id,
            genesis_type,
            genesis_payload,
            genesis_created_at
        )

        cur.execute(
            """
            INSERT INTO ledger_events (
                event_id, event_type, store_id, shop_id, payload_json, prev_hash, event_hash, hash_version, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                genesis_event_id,
                genesis_type,
                STORE_1_ID,
                STORE_1_ID,
                genesis_payload,
                genesis_prev_hash,
                genesis_hash,
                genesis_created_at
            )
        )

        # Event 2: Raju Sharma existing Udhaar ledger recording (Legacy hash_version = 1)
        udhaar_prev_hash = genesis_hash
        udhaar_event_id = "EVT-KHATA-RAJU-001"
        udhaar_type = "CHECKOUT"
        udhaar_payload = json.dumps({
            "action": "OPENING_BALANCE",
            "balance_paise": 24600,
            "customer_id": "CUST-JPR-001",
            "customer_name": "Raju Sharma",
            "store_id": STORE_1_ID
        }, sort_keys=True)
        udhaar_created_at = f"{ref_date}T08:01:00Z"
        udhaar_hash = compute_event_hash(
            udhaar_prev_hash,
            udhaar_event_id,
            udhaar_type,
            udhaar_payload,
            udhaar_created_at
        )

        cur.execute(
            """
            INSERT INTO ledger_events (
                event_id, event_type, store_id, shop_id, payload_json, prev_hash, event_hash, hash_version, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                udhaar_event_id,
                udhaar_type,
                STORE_1_ID,
                STORE_1_ID,
                udhaar_payload,
                udhaar_prev_hash,
                udhaar_hash,
                udhaar_created_at
            )
        )

        # 6. Seed ledger_anchor head for Store #1
        cur.execute(
            """
            INSERT INTO ledger_anchor (store_id, shop_id, last_seq_id, last_hash, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(store_id) DO UPDATE SET
                shop_id = excluded.shop_id,
                last_seq_id = excluded.last_seq_id,
                last_hash = excluded.last_hash,
                updated_at = excluded.updated_at
            """,
            (STORE_1_ID, STORE_1_ID, 2, udhaar_hash, udhaar_created_at),
        )

        conn.commit()
    finally:
        conn.close()


def recreate_database(db_path: Optional[str] = None) -> None:
    """Dev-only helper: removes existing database file and reseeds clean state."""
    target_path = db_path or settings.SQLITE_DB_PATH
    if os.path.exists(target_path):
        for ext in ("", "-wal", "-shm"):
            p = target_path + ext if ext else target_path
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass
    seed_database(db_path=target_path, force_reseed=False)


if __name__ == "__main__":
    import sys
    force = "--reset" in sys.argv or "--force" in sys.argv or os.environ.get("FORCE_RESEED", "").lower() in ("1", "true", "yes")
    if force:
        recreate_database()
    else:
        seed_database(force_reseed=False)
    print("Database seeding completed successfully.")
