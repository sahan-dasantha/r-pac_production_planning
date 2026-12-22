import "./PflHome.css";

export default function PFLHome() {
  return (
    <div className="pfl-dashboard">
      <div className="pfl-welcome">
        <h1>Welcome to PFL Production Planning</h1>
        <p>Manage your production activities from one place.</p>
      </div>

      <div className="pfl-dashboard-grid">
        <div className="pfl-card">
          <h2>Production Planning</h2>
          <p>Plan and organize upcoming production activities.</p>
          <span>Coming soon</span>
        </div>

        <div className="pfl-card">
          <h2>Production Orders</h2>
          <p>View and manage production orders.</p>
          <span>Coming soon</span>
        </div>

        <div className="pfl-card">
          <h2>Daily Production</h2>
          <p>Monitor daily production activities.</p>
          <span>Coming soon</span>
        </div>

        <div className="pfl-card">
          <h2>Reports</h2>
          <p>Review production reports and performance.</p>
          <span>Coming soon</span>
        </div>
      </div>
    </div>
  );
}
