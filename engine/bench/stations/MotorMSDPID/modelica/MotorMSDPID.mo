model MotorMSDPID "MotorMSDLumped under PID position control (Modelica LimPID)"
  parameter Modelica.Units.SI.Resistance R = 1 "Armature resistance";
  parameter Modelica.Units.SI.Inductance L = 0.01 "Armature inductance";
  parameter Real kt(unit = "N.m/A") = 0.05 "Motor constant";
  parameter Modelica.Units.SI.Inertia J = 1e-4 "Rotor inertia";
  parameter Modelica.Units.SI.Length r = 0.01 "Pinion radius";
  parameter Modelica.Units.SI.Mass m = 1 "Mass";
  parameter Modelica.Units.SI.TranslationalSpringConstant ks = 100 "Spring stiffness";
  parameter Modelica.Units.SI.TranslationalDampingConstant b = 2 "Damping";
  Modelica.Electrical.Analog.Sources.SignalVoltage V1 annotation(
    Placement(visible = true, transformation(origin = {-60, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Resistor R1(R = R) annotation(
    Placement(visible = true, transformation(origin = {-30, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Inductor L1(L = L, i(start = 0, fixed = true)) annotation(
    Placement(visible = true, transformation(origin = {0, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.RotationalEMF emf(k = kt) annotation(
    Placement(visible = true, transformation(origin = {30, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Ground G1 annotation(
    Placement(visible = true, transformation(origin = {-60, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Components.IdealGearR2T pinion(ratio = 1/r) annotation(
    Placement(visible = true, transformation(origin = {90, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Components.Mass mass(m = m + J/r^2, s(start = 0, fixed = true), v(start = 0, fixed = true)) annotation(
    Placement(visible = true, transformation(origin = {120, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Components.SpringDamper sd(c = ks, d = b) annotation(
    Placement(visible = true, transformation(origin = {150, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Components.Fixed wall annotation(
    Placement(visible = true, transformation(origin = {180, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Sensors.PositionSensor xs annotation(
    Placement(visible = true, transformation(origin = {120, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Sensors.SpeedSensor vs annotation(
    Placement(visible = true, transformation(origin = {120, -30}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Blocks.Interfaces.RealInput xref(unit = "m") "Position reference" annotation(
    Placement(visible = true, transformation(origin = {-100, 40}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{-120, -10}, {-100, 10}})));
  Modelica.Blocks.Interfaces.RealOutput x(unit = "m") "Mass position" annotation(
    Placement(visible = true, transformation(origin = {160, 0}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{100, 20}, {120, 40}})));
  Modelica.Blocks.Interfaces.RealOutput v(unit = "m/s") "Mass speed" annotation(
    Placement(visible = true, transformation(origin = {160, -30}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{100, -40}, {120, -20}})));
  Modelica.Blocks.Interfaces.RealOutput u(unit = "V") "Motor voltage" annotation(
    Placement(visible = true, transformation(origin = {-60, 80}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{100, -80}, {120, -60}})));
  parameter Real kp = 250 "PID proportional gain (V/m)";
  parameter Real ki = 500 "PID integral gain (V/(m.s))";
  parameter Real kd = 10 "PID derivative gain (V.s/m)";
  parameter Real n = 200 "Derivative filter (rad/s)";
  parameter Modelica.Units.SI.Voltage umax = 24 "Voltage limit";
  Modelica.Blocks.Continuous.LimPID pid(controllerType = Modelica.Blocks.Types.SimpleController.PID, k = kp, Ti = kp/ki, Td = kd/kp, Nd = n*kd/kp, wd = 1, yMax = umax, initType = Modelica.Blocks.Types.Init.InitialState) annotation(
    Placement(visible = true, transformation(origin = {-80, 60}, extent = {{-10, -10}, {10, 10}})));
  Real i(unit = "A") = L1.i "Armature current";
equation
  connect(xref, pid.u_s);
  connect(xs.s, pid.u_m);
  connect(pid.y, V1.v);
  connect(pid.y, u);
  connect(V1.p, R1.p);
  connect(R1.n, L1.p);
  connect(L1.n, emf.p);
  connect(emf.n, V1.n);
  connect(G1.p, V1.n);
  connect(emf.flange, pinion.flangeR);
  connect(pinion.flangeT, mass.flange_a);
  connect(mass.flange_b, sd.flange_a);
  connect(sd.flange_b, wall.flange);
  connect(xs.flange, mass.flange_b);
  connect(vs.flange, mass.flange_b);
  connect(xs.s, x);
  connect(vs.v, v);
end MotorMSDPID;
